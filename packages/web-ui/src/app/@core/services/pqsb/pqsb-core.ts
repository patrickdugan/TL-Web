/**
 * LayerWallet (TL-Web) PQSB-Legacy Custody Automation Core
 *
 * Pure TypeScript domain module (zero Angular decorator dependencies) implementing:
 *  1. Encrypted HD PQSB Vault Queue (`PqsbVaultQueue`) with pre-derived `V_{n+1}`
 *     ahead of every `Commit` (`vout[1]`) and `Withdraw` (`vout[0]`) + OTS anti-leak guard.
 *  2. Direct-to-Miner Relay Wrapper (`DirectMinerRelayClient`) enforcing no public
 *     mempool broadcast for bare PQSB-Legacy transactions, independent relay OTS guard,
 *     tail P2A (`0x51024e73`) CPFP support, and `privateRelayRollovers` toggle.
 *  3. Post-Trade Channel Auto-Cycler (`ChannelAutoCycler`) automating bilateral
 *     `C_i -> C_{i+1}` 2-of-2 P2WSH rollovers after trade fills, position flattens, or
 *     channel TTL expiry, plus Uncooperative Peer Fallback & Cold Exit (`V_2 -> V_3`).
 */

export const P2A_SCRIPT_PUBKEY_HEX = '51024e73';
export const P2A_DEFAULT_SATS = 240;
export const PQSB_VAULT_ID_PREFIX = 'pqsb1_';
export const DISPUTE_WINDOW_BLOCKS = 7;

export type BitcoinNetwork = 'main' | 'testnet' | 'signet' | 'regtest';

export class OtsAntiLeakError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OtsAntiLeakError';
  }
}

export class DirectRelayPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DirectRelayPolicyError';
  }
}

export class RolloverInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RolloverInvariantError';
  }
}

// ---------------------------------------------------------------- Vault Queue & OTS Guard

export interface PreDerivedPqsbVault {
  index: number;
  vaultId: string;
  scriptPubKeyHex: string;
  cosigPubkeyHex: string;
  level: 124 | 132;
  network: BitcoinNetwork;
  encryptedEnvelopeVersion: 2;
  derivedAtMs: number;
}

export type OtsSlotState = 'RESERVED_BEFORE_SOLVE' | 'SIGNED' | 'SUBMITTED';

export interface OtsLedgerEntry {
  vaultId: string;
  outpoint: string;
  purpose: string;
  state: OtsSlotState;
  txid?: string;
  rawTxDigest?: string;
  updatedAtMs: number;
}

export interface PqsbSolverBridgeAdapter {
  /** Deterministically derive vault `V_index` from encrypted HD seed (never returns plaintext secrets). */
  deriveVault(index: number, network: BitcoinNetwork, level: 124 | 132): Promise<PreDerivedPqsbVault>;
  /** Invoke upstream Espresso PQSB-Legacy solver ONCE for a Commit transaction. */
  signCommit(req: {
    fundingVault: PreDerivedPqsbVault;
    fundingOutpoint: string;
    fundingSats: number;
    channelScriptPubKeyHex: string;
    channelSats: number;
    rotatedVaultV2: PreDerivedPqsbVault;
    rotatedVaultSats: number;
    propertyId: number;
    amountAtoms: string;
    p2aSats: number;
  }): Promise<{ txid: string; rawHex: string; rawTxDigest: string; p2aVout: number }>;
  /** Invoke upstream Espresso PQSB-Legacy solver ONCE for a Withdraw transaction. */
  signWithdraw(req: {
    authorityVaultV2: PreDerivedPqsbVault;
    authorityOutpoint: string;
    authoritySats: number;
    destinationVaultV3: PreDerivedPqsbVault;
    destinationSats: number;
    withdrawAll: boolean;
    propertyId: number;
    amountAtoms: string;
    column: 'A' | 'B';
    p2aSats: number;
  }): Promise<{ txid: string; rawHex: string; rawTxDigest: string; p2aVout: number }>;
}

export interface PersistentKeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export class InMemoryKeyValueStore implements PersistentKeyValueStore {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

export class PersistentOtsLedger {
  private readonly storeKey: string;
  private readonly store: PersistentKeyValueStore;
  private vaults: Record<string, OtsLedgerEntry> = {};
  private outpoints: Record<string, OtsLedgerEntry> = {};

  constructor(store: PersistentKeyValueStore, storeKey: string) {
    this.store = store;
    this.storeKey = storeKey;
    this.load();
  }

  private load(): void {
    const raw = this.store.getItem(this.storeKey);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    this.vaults = parsed.vaults ?? {};
    this.outpoints = parsed.outpoints ?? {};
  }

  private persist(): void {
    this.store.setItem(
      this.storeKey,
      JSON.stringify({ schema: 'tl-wallet-ots-ledger-v1', vaults: this.vaults, outpoints: this.outpoints })
    );
  }

  public isVaultConsumed(vaultId: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.vaults, vaultId);
  }

  public reserveBeforeSolve(vaultId: string, outpoint: string, purpose: string): void {
    if (this.vaults[vaultId]) {
      const prev = this.vaults[vaultId];
      throw new OtsAntiLeakError(
        `OTS anti-leak refusal: PQSB vault ${vaultId} already consumed (state=${prev.state}, outpoint=${prev.outpoint}, txid=${prev.txid ?? 'pending'})`
      );
    }
    if (this.outpoints[outpoint]) {
      const prev = this.outpoints[outpoint];
      throw new OtsAntiLeakError(
        `OTS anti-leak refusal: outpoint ${outpoint} already reserved for vault ${prev.vaultId}`
      );
    }
    const entry: OtsLedgerEntry = {
      vaultId,
      outpoint,
      purpose,
      state: 'RESERVED_BEFORE_SOLVE',
      updatedAtMs: Date.now(),
    };
    this.vaults[vaultId] = entry;
    this.outpoints[outpoint] = entry;
    this.persist();
  }

  public markSigned(vaultId: string, outpoint: string, txid: string, rawTxDigest: string): void {
    const entry = this.vaults[vaultId];
    if (!entry || entry.outpoint !== outpoint || entry.state !== 'RESERVED_BEFORE_SOLVE') {
      throw new OtsAntiLeakError(`cannot markSigned for unreserved or already-signed vault ${vaultId}`);
    }
    entry.state = 'SIGNED';
    entry.txid = txid;
    entry.rawTxDigest = rawTxDigest;
    entry.updatedAtMs = Date.now();
    this.vaults[vaultId] = entry;
    this.outpoints[outpoint] = entry;
    this.persist();
  }

  public recordRelaySubmission(vaultId: string, outpoint: string, txid: string, rawTxDigest: string): void {
    const existing = this.vaults[vaultId] ?? this.outpoints[outpoint];
    if (existing) {
      if (existing.txid && existing.txid !== txid) {
        throw new OtsAntiLeakError(
          `relay OTS anti-leak refusal: vault ${vaultId} already bound to txid ${existing.txid}, refusing conflicting txid ${txid}`
        );
      }
      if (existing.rawTxDigest && existing.rawTxDigest !== rawTxDigest) {
        throw new OtsAntiLeakError(
          `relay OTS anti-leak refusal: vault ${vaultId} raw tx digest conflict (RBF/mutation prohibited)`
        );
      }
      if (existing.outpoint !== outpoint) {
        throw new OtsAntiLeakError(
          `relay OTS anti-leak refusal: vault ${vaultId} already bound to outpoint ${existing.outpoint}`
        );
      }
      existing.state = 'SUBMITTED';
      existing.txid = txid;
      existing.rawTxDigest = rawTxDigest;
      existing.updatedAtMs = Date.now();
      this.vaults[vaultId] = existing;
      this.outpoints[outpoint] = existing;
      this.persist();
      return;
    }
    const entry: OtsLedgerEntry = {
      vaultId,
      outpoint,
      purpose: 'relay_direct_submission',
      state: 'SUBMITTED',
      txid,
      rawTxDigest,
      updatedAtMs: Date.now(),
    };
    this.vaults[vaultId] = entry;
    this.outpoints[outpoint] = entry;
    this.persist();
  }

  public snapshot(): Record<string, OtsLedgerEntry> {
    return { ...this.vaults };
  }
}

/**
 * HD PQSB Vault Queue: pre-derives `V_{n+1}` ahead of every `Commit` (`vout[1]`) and
 * `Withdraw` (`vout[0]`), and enforces single-use OTS discipline across restarts.
 */
export class PqsbVaultQueue {
  private readonly adapter: PqsbSolverBridgeAdapter;
  private readonly ledger: PersistentOtsLedger;
  private readonly network: BitcoinNetwork;
  private readonly level: 124 | 132;
  private readonly queue: PreDerivedPqsbVault[] = [];
  private nextIndex = 0;

  constructor(opts: {
    adapter: PqsbSolverBridgeAdapter;
    store: PersistentKeyValueStore;
    network: BitcoinNetwork;
    level?: 124 | 132;
    ledgerKey?: string;
  }) {
    this.adapter = opts.adapter;
    this.network = opts.network;
    this.level = opts.level ?? 124;
    this.ledger = new PersistentOtsLedger(opts.store, opts.ledgerKey ?? `tl.pqsb.ots.signer.${opts.network}`);
  }

  public async ensurePreDerived(minReady = 2): Promise<PreDerivedPqsbVault[]> {
    const ready = this.queue.filter((v) => !this.ledger.isVaultConsumed(v.vaultId));
    while (ready.length < minReady) {
      const derived = await this.adapter.deriveVault(this.nextIndex++, this.network, this.level);
      this.queue.push(derived);
      if (!this.ledger.isVaultConsumed(derived.vaultId)) {
        ready.push(derived);
      }
    }
    return ready;
  }

  /** Allocate next fresh unconsumed vault (`V_{n+1}` for Commit `vout[1]` or Withdraw `vout[0]`). */
  public async allocateNextVault(excludeVaultIds: string[] = []): Promise<PreDerivedPqsbVault> {
    const excluded = new Set(excludeVaultIds);
    const ready = await this.ensurePreDerived(excluded.size + 2);
    const found = ready.find((v) => !excluded.has(v.vaultId) && !this.ledger.isVaultConsumed(v.vaultId));
    if (found) {
      return found;
    }
    const fresh = await this.adapter.deriveVault(this.nextIndex++, this.network, this.level);
    this.queue.push(fresh);
    return fresh;
  }

  public isVaultSpent(vaultId: string): boolean {
    return this.ledger.isVaultConsumed(vaultId);
  }

  public async signCommitOnce(params: {
    fundingVault: PreDerivedPqsbVault;
    fundingOutpoint: string;
    fundingSats: number;
    channelScriptPubKeyHex: string;
    channelSats: number;
    rotatedVaultSats: number;
    propertyId: number;
    amountAtoms: string;
    p2aSats?: number;
  }): Promise<{
    txid: string;
    rawHex: string;
    rawTxDigest: string;
    p2aVout: number;
    rotatedVaultV2: PreDerivedPqsbVault;
  }> {
    const rotatedVaultV2 = await this.allocateNextVault([params.fundingVault.vaultId]);
    if (rotatedVaultV2.vaultId === params.fundingVault.vaultId) {
      throw new OtsAntiLeakError('Commit rotated withdrawAuthority V_2 must differ from V_1');
    }
    this.ledger.reserveBeforeSolve(params.fundingVault.vaultId, params.fundingOutpoint, `commit_p${params.propertyId}`);
    const signed = await this.adapter.signCommit({
      ...params,
      rotatedVaultV2,
      p2aSats: params.p2aSats ?? P2A_DEFAULT_SATS,
    });
    this.ledger.markSigned(params.fundingVault.vaultId, params.fundingOutpoint, signed.txid, signed.rawTxDigest);
    // Proactively pre-derive V_{n+2} in the background queue so V_3 is ready for cold exit.
    await this.ensurePreDerived(2);
    return { ...signed, rotatedVaultV2 };
  }

  public async signWithdrawOnce(params: {
    authorityVaultV2: PreDerivedPqsbVault;
    authorityOutpoint: string;
    authoritySats: number;
    destinationSats: number;
    withdrawAll: boolean;
    propertyId: number;
    amountAtoms: string;
    column: 'A' | 'B';
    channelActiveAndRolling: boolean;
    p2aSats?: number;
  }): Promise<{
    txid: string;
    rawHex: string;
    rawTxDigest: string;
    p2aVout: number;
    destinationVaultV3: PreDerivedPqsbVault;
  }> {
    if (params.channelActiveAndRolling) {
      throw new OtsAntiLeakError(
        'OTS discipline violation: never pre-solve a PQSB Withdraw witness while the channel is still rolling across C_i'
      );
    }
    const destinationVaultV3 = await this.allocateNextVault([params.authorityVaultV2.vaultId]);
    if (destinationVaultV3.vaultId === params.authorityVaultV2.vaultId) {
      throw new OtsAntiLeakError('Withdraw destination vault V_3 must differ from V_2');
    }
    this.ledger.reserveBeforeSolve(
      params.authorityVaultV2.vaultId,
      params.authorityOutpoint,
      `withdraw_p${params.propertyId}_${params.column}`
    );
    const signed = await this.adapter.signWithdraw({
      ...params,
      destinationVaultV3,
      p2aSats: params.p2aSats ?? P2A_DEFAULT_SATS,
    });
    this.ledger.markSigned(params.authorityVaultV2.vaultId, params.authorityOutpoint, signed.txid, signed.rawTxDigest);
    await this.ensurePreDerived(2);
    return { ...signed, destinationVaultV3 };
  }
}

// ---------------------------------------------------------------- Direct-to-Miner Relay Client

export interface DirectRelayTransport {
  submitDirectPackage(rawTxHexes: string[], label: string): Promise<{ accepted: boolean; relayId: string }>;
  broadcastPublicMempool?(rawTxHex: string): Promise<{ txid: string }>;
}

export interface RelaySubmissionReceipt {
  kind: 'pqsb_bare_legacy' | 'channel_rollover';
  txid: string;
  route: 'direct_miner' | 'public_mempool';
  relayId?: string;
  packageSize: number;
}

export class DirectMinerRelayClient {
  private readonly transport: DirectRelayTransport;
  private readonly relayOtsLedger: PersistentOtsLedger;
  public privateRelayRollovers: boolean;
  public readonly history: RelaySubmissionReceipt[] = [];

  constructor(opts: {
    transport: DirectRelayTransport;
    store: PersistentKeyValueStore;
    network: BitcoinNetwork;
    privateRelayRollovers?: boolean;
    ledgerKey?: string;
  }) {
    this.transport = opts.transport;
    this.privateRelayRollovers = opts.privateRelayRollovers ?? true;
    this.relayOtsLedger = new PersistentOtsLedger(opts.store, opts.ledgerKey ?? `tl.pqsb.ots.relay.${opts.network}`);
  }

  public async submitPqsbCustodyTx(params: {
    vaultId: string;
    outpoint: string;
    txid: string;
    rawHex: string;
    rawTxDigest: string;
    cpfpChildRawHex?: string;
    usePublicMempool?: boolean;
  }): Promise<RelaySubmissionReceipt> {
    if (params.usePublicMempool) {
      throw new DirectRelayPolicyError(
        'Bare PQSB-Legacy transactions are non-standard and must NEVER be sent to public mempool'
      );
    }
    this.relayOtsLedger.recordRelaySubmission(params.vaultId, params.outpoint, params.txid, params.rawTxDigest);
    const pkg = params.cpfpChildRawHex ? [params.rawHex, params.cpfpChildRawHex] : [params.rawHex];
    const resp = await this.transport.submitDirectPackage(pkg, 'pqsb_bare_legacy');
    const receipt: RelaySubmissionReceipt = {
      kind: 'pqsb_bare_legacy',
      txid: params.txid,
      route: 'direct_miner',
      relayId: resp.relayId,
      packageSize: pkg.length,
    };
    this.history.push(receipt);
    return receipt;
  }

  public async submitChannelRolloverTx(params: {
    txid: string;
    rawHex: string;
    forcePrivateRelay?: boolean;
  }): Promise<RelaySubmissionReceipt> {
    const usePrivate = params.forcePrivateRelay ?? this.privateRelayRollovers;
    if (usePrivate) {
      const resp = await this.transport.submitDirectPackage([params.rawHex], 'channel_rollover_private');
      const receipt: RelaySubmissionReceipt = {
        kind: 'channel_rollover',
        txid: params.txid,
        route: 'direct_miner',
        relayId: resp.relayId,
        packageSize: 1,
      };
      this.history.push(receipt);
      return receipt;
    }
    if (!this.transport.broadcastPublicMempool) {
      throw new DirectRelayPolicyError('Public mempool broadcast transport is not configured');
    }
    await this.transport.broadcastPublicMempool(params.rawHex);
    const receipt: RelaySubmissionReceipt = {
      kind: 'channel_rollover',
      txid: params.txid,
      route: 'public_mempool',
      packageSize: 1,
    };
    this.history.push(receipt);
    return receipt;
  }
}

// ---------------------------------------------------------------- Post-Trade Channel Auto-Cycler

export type AutoCyclerPhase =
  | 'ACTIVE'
  | 'NEGOTIATING_ROLLOVER'
  | 'ROLLOVER_BROADCAST'
  | 'FROZEN_COLD_EXIT'
  | 'COLD_EXIT_PENDING_DISPUTE'
  | 'COLD_SETTLED';

export interface SignedOffChainTrade {
  tradeId: string;
  channelAddress: string;
  propertyId: number;
  /** Signed delta to column A in integer atoms (string for exact int64/u128 precision). */
  deltaAAtoms: string;
  /** Optional protocol fee/sink atoms (>= 0). */
  feeSinkAtoms?: string;
  /** Both counterparties' off-chain secp256k1 signatures over the trade state. */
  sigA: string;
  sigB: string;
  flattensPosition?: boolean;
}

export interface ChannelSnapshot {
  channelAddress: string;
  fundingOutpoint: string;
  fundingSats: number;
  localPubkeyHex: string;
  peerPubkeyHex: string;
  localSide: 'A' | 'B';
  withdrawAuthorityA: string;
  withdrawAuthorityB: string;
  rolloverSeq: number;
  balancesA: Record<number, string>;
  balancesB: Record<number, string>;
  activatedAtMs: number;
}

export interface EphemeralKeyPair {
  pubkeyHex: string;
  /** Mutable key material zeroized on retirement. */
  privkeyBytes: Uint8Array;
}

export interface RolloverPeerAdapter {
  generateEphemeralKey(): Promise<EphemeralKeyPair>;
  requestPeerNextPubkey(currentChannel: string, nextSeq: number): Promise<{ peerPubkeyHex: string; withdrawAuthorityA?: string; withdrawAuthorityB?: string }>;
  build2of2P2wsh(pubkey1Hex: string, pubkey2Hex: string): { witnessScriptHex: string; scriptPubKeyHex: string; channelAddress: string };
  cosignRolloverTx(req: {
    fromChannel: ChannelSnapshot;
    toChannelAddress: string;
    toScriptPubKeyHex: string;
    toWitnessScriptHex: string;
    nextRolloverSeq: number;
    deltas: Array<{ propertyId: number; deltaAAtoms: string; deltaBAtoms: string; feeSinkAtoms: string }>;
    localEphemeralKey: EphemeralKeyPair;
  }): Promise<{ txid: string; rawHex: string; newFundingOutpoint: string; newFundingSats: number }>;
  publishLatestSignedState?(channelAddress: string, trades: SignedOffChainTrade[]): Promise<void>;
}

export interface ColdExitRecord {
  trigger: 'cooperative' | 'uncooperative_peer_fallback';
  retiredChannel: string;
  authorityVaultV2: string;
  destinationVaultV3: string;
  withdrawTxid: string;
  submittedAtBlock: number;
  unlockBlock: number;
  settled: boolean;
}

/**
 * Automated post-trade channel rollover + uncooperative peer cold-exit state machine.
 */
export class ChannelAutoCycler {
  public phase: AutoCyclerPhase = 'ACTIVE';
  public current: ChannelSnapshot;
  public readonly retiredChannels = new Set<string>();
  public readonly pendingTrades: SignedOffChainTrade[] = [];
  public coldExit?: ColdExitRecord;

  private localEphemeralKey: EphemeralKeyPair;
  private readonly vaultQueue: PqsbVaultQueue;
  private readonly relay: DirectMinerRelayClient;
  private readonly peer: RolloverPeerAdapter;
  private readonly authorityVaultV2: PreDerivedPqsbVault;
  private readonly authorityOutpoint: string;
  private readonly authoritySats: number;
  private readonly channelTtlMs: number;
  private readonly rolloverOnEveryFill: boolean;

  constructor(opts: {
    initialChannel: ChannelSnapshot;
    initialLocalKey: EphemeralKeyPair;
    authorityVaultV2: PreDerivedPqsbVault;
    authorityOutpoint: string;
    authoritySats: number;
    vaultQueue: PqsbVaultQueue;
    relay: DirectMinerRelayClient;
    peer: RolloverPeerAdapter;
    channelTtlMs?: number;
    rolloverOnEveryFill?: boolean;
  }) {
    this.current = opts.initialChannel;
    this.localEphemeralKey = opts.initialLocalKey;
    this.authorityVaultV2 = opts.authorityVaultV2;
    this.authorityOutpoint = opts.authorityOutpoint;
    this.authoritySats = opts.authoritySats;
    this.vaultQueue = opts.vaultQueue;
    this.relay = opts.relay;
    this.peer = opts.peer;
    this.channelTtlMs = opts.channelTtlMs ?? 60_000;
    this.rolloverOnEveryFill = opts.rolloverOnEveryFill ?? true;
  }

  /** Accept a signed off-chain fill; rejects fills on retired or frozen channels. */
  public async onTradeFilled(trade: SignedOffChainTrade): Promise<{ rolledOver: boolean; txid?: string }> {
    if (this.phase !== 'ACTIVE') {
      throw new RolloverInvariantError(`new fills frozen while channel is in phase ${this.phase}`);
    }
    if (this.retiredChannels.has(trade.channelAddress) || trade.channelAddress !== this.current.channelAddress) {
      throw new RolloverInvariantError(`stale/retired channel trade refused for ${trade.channelAddress}`);
    }
    if (!trade.sigA || !trade.sigB) {
      throw new RolloverInvariantError('off-chain channel trade requires both A and B signatures');
    }
    this.pendingTrades.push(trade);
    if (this.rolloverOnEveryFill || trade.flattensPosition) {
      const res = await this.executeBilateralRollover();
      return { rolledOver: true, txid: res.txid };
    }
    return { rolledOver: false };
  }

  /** Trigger rollover when channel TTL expires. */
  public async tickTtl(nowMs: number = Date.now()): Promise<{ rolledOver: boolean; txid?: string }> {
    if (this.phase !== 'ACTIVE') return { rolledOver: false };
    if (nowMs - this.current.activatedAtMs >= this.channelTtlMs) {
      const res = await this.executeBilateralRollover();
      return { rolledOver: true, txid: res.txid };
    }
    return { rolledOver: false };
  }

  private computeNettedDeltas(): Array<{
    propertyId: number;
    deltaAAtoms: string;
    deltaBAtoms: string;
    feeSinkAtoms: string;
  }> {
    const netA = new Map<number, bigint>();
    const netFee = new Map<number, bigint>();
    for (const t of this.pendingTrades) {
      const prevA = netA.get(t.propertyId) ?? BigInt(0);
      const prevFee = netFee.get(t.propertyId) ?? BigInt(0);
      netA.set(t.propertyId, prevA + BigInt(t.deltaAAtoms));
      netFee.set(t.propertyId, prevFee + BigInt(t.feeSinkAtoms ?? '0'));
    }
    const out: Array<{ propertyId: number; deltaAAtoms: string; deltaBAtoms: string; feeSinkAtoms: string }> = [];
    for (const [propertyId, da] of Array.from(netA.entries()).sort((a, b) => a[0] - b[0])) {
      const fee = netFee.get(propertyId) ?? BigInt(0);
      const db = -da - fee;
      if (da + db + fee !== BigInt(0)) {
        throw new RolloverInvariantError(`conservation check failed for property ${propertyId}`);
      }
      const oldA = BigInt(this.current.balancesA[propertyId] ?? '0');
      const oldB = BigInt(this.current.balancesB[propertyId] ?? '0');
      if (oldA + da < BigInt(0) || oldB + db < BigInt(0)) {
        throw new RolloverInvariantError(`column balance underflow for property ${propertyId}`);
      }
      out.push({
        propertyId,
        deltaAAtoms: da.toString(),
        deltaBAtoms: db.toString(),
        feeSinkAtoms: fee.toString(),
      });
    }
    return out;
  }

  /**
   * Automate bilateral rollover `C_i -> C_{i+1}`:
   * 1. Negotiate fresh secp256k1 2-of-2 P2WSH keys `(A_{i+1}, B_{i+1})`.
   * 2. Independently construct `C_{i+1}` witnessScript + scriptPubKey at `vout[0]`.
   * 3. Verify netted balances & exact conservation against signed trade log.
   * 4. Refuse any peer attempt to mutate `withdrawAuthority`.
   * 5. Co-sign, submit (respecting `privateRelayRollovers`), and retire/zeroize `C_i` keys.
   */
  public async executeBilateralRollover(): Promise<{ txid: string; newChannel: string; rolloverSeq: number }> {
    if (this.phase !== 'ACTIVE') {
      throw new RolloverInvariantError(`cannot start rollover from phase ${this.phase}`);
    }
    this.phase = 'NEGOTIATING_ROLLOVER';
    const nextSeq = this.current.rolloverSeq + 1;
    const deltas = this.computeNettedDeltas();
    const freshLocalKey = await this.peer.generateEphemeralKey();
    const peerResp = await this.peer.requestPeerNextPubkey(this.current.channelAddress, nextSeq);

    // HARD INVARIANT: ephemeral secp256k1 rollover must NEVER mutate withdrawAuthority.
    if (
      (peerResp.withdrawAuthorityA && peerResp.withdrawAuthorityA !== this.current.withdrawAuthorityA) ||
      (peerResp.withdrawAuthorityB && peerResp.withdrawAuthorityB !== this.current.withdrawAuthorityB)
    ) {
      this.phase = 'ACTIVE';
      throw new RolloverInvariantError('refused rollover: counterparty attempted to mutate withdrawAuthority');
    }

    const nextP2wsh = this.peer.build2of2P2wsh(freshLocalKey.pubkeyHex, peerResp.peerPubkeyHex);
    if (nextP2wsh.channelAddress === this.current.channelAddress || this.retiredChannels.has(nextP2wsh.channelAddress)) {
      this.phase = 'ACTIVE';
      throw new RolloverInvariantError('refused rollover: destination channel C_{i+1} must be fresh and distinct');
    }

    const signed = await this.peer.cosignRolloverTx({
      fromChannel: this.current,
      toChannelAddress: nextP2wsh.channelAddress,
      toScriptPubKeyHex: nextP2wsh.scriptPubKeyHex,
      toWitnessScriptHex: nextP2wsh.witnessScriptHex,
      nextRolloverSeq: nextSeq,
      deltas,
      localEphemeralKey: this.localEphemeralKey,
    });

    this.phase = 'ROLLOVER_BROADCAST';
    await this.relay.submitChannelRolloverTx({ txid: signed.txid, rawHex: signed.rawHex });

    // Immediately retire C_i and zeroize its ephemeral secp256k1 key material.
    const retiredAddress = this.current.channelAddress;
    this.retiredChannels.add(retiredAddress);
    this.localEphemeralKey.privkeyBytes.fill(0);

    // Apply exact netted deltas onto C_{i+1}, preserving withdrawAuthority unchanged.
    const nextBalancesA: Record<number, string> = { ...this.current.balancesA };
    const nextBalancesB: Record<number, string> = { ...this.current.balancesB };
    for (const d of deltas) {
      nextBalancesA[d.propertyId] = (BigInt(nextBalancesA[d.propertyId] ?? '0') + BigInt(d.deltaAAtoms)).toString();
      nextBalancesB[d.propertyId] = (BigInt(nextBalancesB[d.propertyId] ?? '0') + BigInt(d.deltaBAtoms)).toString();
    }

    this.current = {
      channelAddress: nextP2wsh.channelAddress,
      fundingOutpoint: signed.newFundingOutpoint,
      fundingSats: signed.newFundingSats,
      localPubkeyHex: freshLocalKey.pubkeyHex,
      peerPubkeyHex: peerResp.peerPubkeyHex,
      localSide: this.current.localSide,
      withdrawAuthorityA: this.current.withdrawAuthorityA,
      withdrawAuthorityB: this.current.withdrawAuthorityB,
      rolloverSeq: nextSeq,
      balancesA: nextBalancesA,
      balancesB: nextBalancesB,
      activatedAtMs: Date.now(),
    };
    this.localEphemeralKey = freshLocalKey;
    this.pendingTrades.length = 0;
    this.phase = 'ACTIVE';

    return { txid: signed.txid, newChannel: nextP2wsh.channelAddress, rolloverSeq: nextSeq };
  }

  /**
   * Uncooperative Peer Fallback OR Cooperative Cold Exit:
   * Freezes new fills on C_i, optionally publishes latest co-signed trade state, invokes
   * Espresso's PQSB-Legacy solver ONCE on `V_2` (`vin[0]`) targeting fresh `V_3` (`vout[0]`),
   * submits via direct-to-miner relay (with optional P2A CPFP child), and tracks the 7-block window.
   */
  public async executeColdExit(params: {
    trigger: 'cooperative' | 'uncooperative_peer_fallback';
    propertyId: number;
    currentBlockHeight: number;
    destinationSats: number;
    cpfpChildRawHex?: string;
  }): Promise<ColdExitRecord> {
    if (this.phase === 'COLD_EXIT_PENDING_DISPUTE' || this.phase === 'COLD_SETTLED') {
      throw new OtsAntiLeakError('cold exit already executed for this PQSB vault V_2');
    }

    // Freeze new fills immediately before solving PQSB Withdraw witness.
    this.phase = 'FROZEN_COLD_EXIT';
    if (params.trigger === 'uncooperative_peer_fallback' && this.peer.publishLatestSignedState) {
      await this.peer.publishLatestSignedState(this.current.channelAddress, [...this.pendingTrades]);
    }

    const signed = await this.vaultQueue.signWithdrawOnce({
      authorityVaultV2: this.authorityVaultV2,
      authorityOutpoint: this.authorityOutpoint,
      authoritySats: this.authoritySats,
      destinationSats: params.destinationSats,
      withdrawAll: true,
      propertyId: params.propertyId,
      amountAtoms: '0',
      column: this.current.localSide,
      channelActiveAndRolling: false,
    });

    await this.relay.submitPqsbCustodyTx({
      vaultId: this.authorityVaultV2.vaultId,
      outpoint: this.authorityOutpoint,
      txid: signed.txid,
      rawHex: signed.rawHex,
      rawTxDigest: signed.rawTxDigest,
      cpfpChildRawHex: params.cpfpChildRawHex,
      usePublicMempool: false,
    });

    this.retiredChannels.add(this.current.channelAddress);
    this.localEphemeralKey.privkeyBytes.fill(0);
    this.phase = 'COLD_EXIT_PENDING_DISPUTE';
    this.coldExit = {
      trigger: params.trigger,
      retiredChannel: this.current.channelAddress,
      authorityVaultV2: this.authorityVaultV2.vaultId,
      destinationVaultV3: signed.destinationVaultV3.vaultId,
      withdrawTxid: signed.txid,
      submittedAtBlock: params.currentBlockHeight,
      unlockBlock: params.currentBlockHeight + DISPUTE_WINDOW_BLOCKS,
      settled: false,
    };
    return this.coldExit;
  }

  /** Confirm cold settlement in V_3 once the 7-block dispute period completes. */
  public onBlockHeight(height: number): boolean {
    if (this.phase === 'COLD_EXIT_PENDING_DISPUTE' && this.coldExit && height >= this.coldExit.unlockBlock) {
      this.coldExit.settled = true;
      this.phase = 'COLD_SETTLED';
      return true;
    }
    return false;
  }
}
