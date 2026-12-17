/**
 * LayerWallet (TL-Web) PQSB-Legacy Auto-Cycler & Vault Queue Verification Suite.
 *
 * Uses Node v24 native TypeScript import of `src/app/@core/services/pqsb/pqsb-core.ts`
 * to exercise:
 *  1. Encrypted HD PQSB Vault Queue pre-derivation (`V_1`, `V_2`, `V_3`).
 *  2. Commit (`V_1 -> C_1 + V_2`) + OTS anti-leak guard refusing second spend of `V_1`
 *     and refusing pre-solved Withdraw while channel is active.
 *  3. Post-trade automated bilateral rollovers `C_1 -> C_2 -> C_3` (with both private
 *     relay and public mempool toggle), asserting exact netted balance conservation,
 *     immediate retirement + ephemeral key zeroization of `C_1`/`C_2`, stale `C_1`
 *     trade replay rejection, and unchanged `withdrawAuthority`.
 *  4. Counterparty mutation attack rejection (peer attempts to alter `withdrawAuthority`).
 *  5. Uncooperative peer fallback & cold exit (`V_2 -> V_3` via direct-to-miner relay
 *     with P2A CPFP package, 7-block dispute window, cold settlement confirmation, and
 *     double-spend refusal on `V_2` in both signer and relay OTS ledgers).
 */

const assert = require('assert');
const crypto = require('crypto');
const path = require('path');

async function main() {
  const corePath = path.resolve(__dirname, '../src/app/@core/services/pqsb/pqsb-core.ts');
  const core = await import('file:///' + corePath.replace(/\\/g, '/'));

  const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');

  const store = new core.InMemoryKeyValueStore();
  const relayStore = new core.InMemoryKeyValueStore();

  // Black-box solver bridge mock for unit-level state-machine testing
  // (live upstream EspressoSystems/PQSB + Bitcoin Core v31.1.0 is tested in the regtest suite).
  const adapter = {
    async deriveVault(index, network, level) {
      const spk = sha256Hex(`pqsb-legacy-spk-${network}-${level}-${index}`).repeat(10);
      const vid = core.PQSB_VAULT_ID_PREFIX + sha256Hex(Buffer.from(spk, 'hex'));
      return {
        index,
        vaultId: vid,
        scriptPubKeyHex: spk,
        cosigPubkeyHex: '02' + sha256Hex(`cosig-${index}`),
        level,
        network,
        encryptedEnvelopeVersion: 2,
        derivedAtMs: Date.now(),
      };
    },
    async signCommit(req) {
      const rawHex = sha256Hex(`commit-${req.fundingVault.vaultId}-${req.rotatedVaultV2.vaultId}-${req.amountAtoms}`);
      return {
        txid: sha256Hex(`txid-commit-${rawHex}`),
        rawHex,
        rawTxDigest: sha256Hex(rawHex),
        p2aVout: 3,
      };
    },
    async signWithdraw(req) {
      const rawHex = sha256Hex(`withdraw-${req.authorityVaultV2.vaultId}-${req.destinationVaultV3.vaultId}`);
      return {
        txid: sha256Hex(`txid-withdraw-${rawHex}`),
        rawHex,
        rawTxDigest: sha256Hex(rawHex),
        p2aVout: 2,
      };
    },
  };

  const directLog = [];
  const publicLog = [];
  const transport = {
    async submitDirectPackage(rawTxHexes, label) {
      directLog.push({ rawTxHexes, label });
      return { accepted: true, relayId: `miner-${directLog.length}` };
    },
    async broadcastPublicMempool(rawTxHex) {
      publicLog.push(rawTxHex);
      return { txid: sha256Hex(rawTxHex) };
    },
  };

  const vaultQueue = new core.PqsbVaultQueue({ adapter, store, network: 'regtest', level: 124 });
  const relay = new core.DirectMinerRelayClient({
    transport,
    store: relayStore,
    network: 'regtest',
    privateRelayRollovers: true,
  });

  // 1. Pre-derive V_1 and V_2 ahead of Commit
  const initialReady = await vaultQueue.ensurePreDerived(2);
  assert.strictEqual(initialReady.length, 2);
  const v1 = initialReady[0];

  // 2. Commit V_1 -> C_1 + V_2 (pre-derived automatically)
  const commitRes = await vaultQueue.signCommitOnce({
    fundingVault: v1,
    fundingOutpoint: '11'.repeat(32) + ':0',
    fundingSats: 100_000,
    channelScriptPubKeyHex: '0020' + '22'.repeat(32),
    channelSats: 20_000,
    rotatedVaultSats: 70_000,
    propertyId: 1,
    amountAtoms: '500000000',
  });
  const v2 = commitRes.rotatedVaultV2;
  assert.notStrictEqual(v1.vaultId, v2.vaultId);
  assert.strictEqual(vaultQueue.isVaultSpent(v1.vaultId), true);
  assert.strictEqual(vaultQueue.isVaultSpent(v2.vaultId), false);

  // Refuses public mempool broadcast for bare PQSB Commit
  await assert.rejects(
    () =>
      relay.submitPqsbCustodyTx({
        vaultId: v1.vaultId,
        outpoint: '11'.repeat(32) + ':0',
        txid: commitRes.txid,
        rawHex: commitRes.rawHex,
        rawTxDigest: commitRes.rawTxDigest,
        usePublicMempool: true,
      }),
    core.DirectRelayPolicyError
  );

  // Submits Commit via direct-to-miner relay
  const commitReceipt = await relay.submitPqsbCustodyTx({
    vaultId: v1.vaultId,
    outpoint: '11'.repeat(32) + ':0',
    txid: commitRes.txid,
    rawHex: commitRes.rawHex,
    rawTxDigest: commitRes.rawTxDigest,
  });
  assert.strictEqual(commitReceipt.route, 'direct_miner');

  // OTS anti-leak guard refuses second spend of V_1
  await assert.rejects(
    () =>
      vaultQueue.signCommitOnce({
        fundingVault: v1,
        fundingOutpoint: '11'.repeat(32) + ':0',
        fundingSats: 100_000,
        channelScriptPubKeyHex: '0020' + '33'.repeat(32),
        channelSats: 20_000,
        rotatedVaultSats: 70_000,
        propertyId: 1,
        amountAtoms: '500000000',
      }),
    core.OtsAntiLeakError
  );

  // OTS discipline refuses pre-solving Withdraw while channel is still rolling
  await assert.rejects(
    () =>
      vaultQueue.signWithdrawOnce({
        authorityVaultV2: v2,
        authorityOutpoint: `${commitRes.txid}:1`,
        authoritySats: 70_000,
        destinationSats: 65_000,
        withdrawAll: true,
        propertyId: 1,
        amountAtoms: '0',
        column: 'A',
        channelActiveAndRolling: true,
      }),
    core.OtsAntiLeakError
  );

  // 3. Post-Trade Channel Auto-Cycler: C_1 -> C_2 -> C_3
  let keyCounter = 1;
  let rogueMutateAuthority = false;
  const publishedStates = [];
  const peer = {
    async generateEphemeralKey() {
      const idx = keyCounter++;
      const priv = new Uint8Array(32).fill(idx);
      return { pubkeyHex: '02' + sha256Hex(`local-ephem-${idx}`), privkeyBytes: priv };
    },
    async requestPeerNextPubkey(_currentChannel, nextSeq) {
      return {
        peerPubkeyHex: '03' + sha256Hex(`peer-ephem-${nextSeq}`),
        withdrawAuthorityA: rogueMutateAuthority ? 'pqsb1_' + 'ff'.repeat(32) : v2.vaultId,
        withdrawAuthorityB: 'pqsb1_' + 'bb'.repeat(32),
      };
    },
    build2of2P2wsh(pk1, pk2) {
      const sorted = [pk1, pk2].sort();
      const ws = `5221${sorted[0]}21${sorted[1]}52ae`;
      const hash = sha256Hex(Buffer.from(ws, 'hex'));
      return {
        witnessScriptHex: ws,
        scriptPubKeyHex: `0020${hash}`,
        channelAddress: `bcrt1q${hash.slice(0, 58)}`,
      };
    },
    async cosignRolloverTx(req) {
      const rawHex = sha256Hex(`rollover-${req.fromChannel.channelAddress}-${req.toChannelAddress}-${req.nextRolloverSeq}`);
      const txid = sha256Hex(`txid-${rawHex}`);
      return {
        txid,
        rawHex,
        newFundingOutpoint: `${txid}:0`,
        newFundingSats: req.fromChannel.fundingSats - 500,
      };
    },
    async publishLatestSignedState(channelAddress, trades) {
      publishedStates.push({ channelAddress, trades });
    },
  };

  const c1LocalKey = await peer.generateEphemeralKey();
  const c1PeerPub = '03' + sha256Hex('peer-ephem-0');
  const c1P2wsh = peer.build2of2P2wsh(c1LocalKey.pubkeyHex, c1PeerPub);
  const bWithdrawAuth = 'pqsb1_' + 'bb'.repeat(32);

  const cycler = new core.ChannelAutoCycler({
    initialChannel: {
      channelAddress: c1P2wsh.channelAddress,
      fundingOutpoint: `${commitRes.txid}:0`,
      fundingSats: 20_000,
      localPubkeyHex: c1LocalKey.pubkeyHex,
      peerPubkeyHex: c1PeerPub,
      localSide: 'A',
      withdrawAuthorityA: v2.vaultId,
      withdrawAuthorityB: bWithdrawAuth,
      rolloverSeq: 0,
      balancesA: { 1: '500000000' },
      balancesB: { 1: '500000000' },
      activatedAtMs: Date.now(),
    },
    initialLocalKey: c1LocalKey,
    authorityVaultV2: v2,
    authorityOutpoint: `${commitRes.txid}:1`,
    authoritySats: 70_000,
    vaultQueue,
    relay,
    peer,
    channelTtlMs: 30_000,
    rolloverOnEveryFill: true,
  });

  // Trade 1 on C_1 triggers automated rollover C_1 -> C_2 via private relay
  const r1 = await cycler.onTradeFilled({
    tradeId: 't-1',
    channelAddress: c1P2wsh.channelAddress,
    propertyId: 1,
    deltaAAtoms: '-125000000',
    feeSinkAtoms: '0',
    sigA: 'sigA1',
    sigB: 'sigB1',
  });
  assert.strictEqual(r1.rolledOver, true);
  const c2Address = cycler.current.channelAddress;
  assert.notStrictEqual(c2Address, c1P2wsh.channelAddress);
  assert.strictEqual(cycler.current.rolloverSeq, 1);
  assert.strictEqual(cycler.current.balancesA[1], '375000000');
  assert.strictEqual(cycler.current.balancesB[1], '625000000');
  assert.strictEqual(cycler.current.withdrawAuthorityA, v2.vaultId);
  assert.strictEqual(cycler.retiredChannels.has(c1P2wsh.channelAddress), true);
  // C_1 ephemeral private key zeroized!
  assert.strictEqual(c1LocalKey.privkeyBytes.every((b) => b === 0), true);
  // Private relay toggle routed rollover 1 privately
  assert.strictEqual(relay.history[relay.history.length - 1].route, 'direct_miner');

  // Stale C_1 trade replay rejected!
  await assert.rejects(
    () =>
      cycler.onTradeFilled({
        tradeId: 'stale-c1',
        channelAddress: c1P2wsh.channelAddress,
        propertyId: 1,
        deltaAAtoms: '-1000',
        sigA: 'sigA_stale',
        sigB: 'sigB_stale',
      }),
    core.RolloverInvariantError
  );

  // Rogue counterparty attempting to mutate withdrawAuthority is rejected!
  rogueMutateAuthority = true;
  await assert.rejects(
    () =>
      cycler.onTradeFilled({
        tradeId: 'rogue-auth',
        channelAddress: c2Address,
        propertyId: 1,
        deltaAAtoms: '25000000',
        sigA: 'sigA2',
        sigB: 'sigB2',
      }),
    core.RolloverInvariantError
  );
  rogueMutateAuthority = false;
  cycler.pendingTrades.length = 0;

  // Toggle privateRelayRollovers=false for C_2 -> C_3 to verify both modes work
  relay.privateRelayRollovers = false;
  const r2 = await cycler.onTradeFilled({
    tradeId: 't-2',
    channelAddress: c2Address,
    propertyId: 1,
    deltaAAtoms: '25000000',
    feeSinkAtoms: '5000000',
    sigA: 'sigA2',
    sigB: 'sigB2',
  });
  assert.strictEqual(r2.rolledOver, true);
  const c3Address = cycler.current.channelAddress;
  assert.strictEqual(cycler.current.rolloverSeq, 2);
  assert.strictEqual(cycler.current.balancesA[1], '400000000');
  assert.strictEqual(cycler.current.balancesB[1], '595000000');
  assert.strictEqual(cycler.current.withdrawAuthorityA, v2.vaultId);
  assert.strictEqual(relay.history[relay.history.length - 1].route, 'public_mempool');

  // 4. Uncooperative Peer Fallback & Cold Exit (V_2 -> V_3 + P2A CPFP + 7 blocks)
  const coldExit = await cycler.executeColdExit({
    trigger: 'uncooperative_peer_fallback',
    propertyId: 1,
    currentBlockHeight: 200,
    destinationSats: 64_000,
    cpfpChildRawHex: '02000000cpfpchild',
  });
  assert.strictEqual(coldExit.trigger, 'uncooperative_peer_fallback');
  assert.strictEqual(coldExit.authorityVaultV2, v2.vaultId);
  assert.notStrictEqual(coldExit.destinationVaultV3, v2.vaultId);
  assert.strictEqual(coldExit.unlockBlock, 207);
  assert.strictEqual(publishedStates.length, 1);
  assert.strictEqual(relay.history[relay.history.length - 1].route, 'direct_miner');
  assert.strictEqual(relay.history[relay.history.length - 1].packageSize, 2);

  // Cannot book trades once frozen for cold exit
  await assert.rejects(
    () =>
      cycler.onTradeFilled({
        tradeId: 'post-freeze',
        channelAddress: c3Address,
        propertyId: 1,
        deltaAAtoms: '1',
        sigA: 'a',
        sigB: 'b',
      }),
    core.RolloverInvariantError
  );

  // Cannot execute a second spend from V_2 in either auto-cycler OR relay wrapper
  await assert.rejects(
    () =>
      cycler.executeColdExit({
        trigger: 'cooperative',
        propertyId: 1,
        currentBlockHeight: 201,
        destinationSats: 64_000,
      }),
    core.OtsAntiLeakError
  );
  await assert.rejects(
    () =>
      relay.submitPqsbCustodyTx({
        vaultId: v2.vaultId,
        outpoint: `${commitRes.txid}:1`,
        txid: 'ff'.repeat(32),
        rawHex: '02000000conflict',
        rawTxDigest: sha256Hex('conflict'),
      }),
    core.OtsAntiLeakError
  );

  // 7-block dispute window confirmation
  assert.strictEqual(cycler.onBlockHeight(206), false);
  assert.strictEqual(cycler.phase, 'COLD_EXIT_PENDING_DISPUTE');
  assert.strictEqual(cycler.onBlockHeight(207), true);
  assert.strictEqual(cycler.phase, 'COLD_SETTLED');
  assert.strictEqual(cycler.coldExit.settled, true);

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        v1: v1.vaultId,
        v2: v2.vaultId,
        v3: coldExit.destinationVaultV3,
        rollovers: [c1P2wsh.channelAddress, c2Address, c3Address],
        directSubmissions: directLog.length,
        publicRollovers: publicLog.length,
        coldExitUnlockBlock: coldExit.unlockBlock,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
