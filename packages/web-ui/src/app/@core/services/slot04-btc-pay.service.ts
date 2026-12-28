import { Injectable } from '@angular/core';

export type WhirMode = 'Standard' | 'ZeroKnowledge';
export type Slot04OrderStatus =
  | 'open'
  | 'locked'
  | 'settled_cooperative'
  | 'settled_zk_proof'
  | 'canceled'
  | 'expired';

export interface VerifiedTelemetryProfile {
  mode: WhirMode;
  label: string;
  r1csConstraints: number;
  r1csWitnessUsed: number;
  r1csWitnessPadded: number;
  proofBytes: number;
  proofKiB: string;
  proverMs: number;
  verifierMs: number;
  circuitVkHash: string;
  r1csHash: string;
  finalMainHash: string;
  privacyNote: string;
}

export interface Slot04WireFrameSpec {
  name: string;
  txType: number;
  frameByteHex: string;
  compactBytes: number;
  fullBytes: number;
  role: string;
  summary: string;
}

export interface AdversarialControlRecord {
  id: number;
  name: string;
  attackVector: string;
  rejectReason: string;
  drift: string;
}

export interface Slot04OrderForm {
  orderSeqId: number;
  salePropertyId: number;
  saleTicker: string;
  saleAmount: number;
  bondPropertyId: number;
  bondTicker: string;
  bondAmount: number;
  requiredSats: number;
  expiryHeight: number;
  minConfirmations: number;
  coopGraceBlocks: number;
  bondSlashBps: number;
  whirMode: WhirMode;
  networkId: 'REGT' | 'TST4';
  sellerScriptPubKey: string;
  paymentTxidHex: string;
  paymentVout: number;
}

export interface EncodedSlot04Frames {
  policyJson: string;
  policyHashHex: string;
  paymentNullifierHex: string;
  bundleHashHex: string;
  createHex: string;
  createBytes: number;
  createOpReturnHex: string;
  acceptHex: string;
  acceptBytes: number;
  coopReleaseHex: string;
  coopReleaseBytes: number;
  zkClearHex: string;
  zkClearBytes: number;
  zkClearOpReturnHex: string;
  cancelOrExpireHex: string;
  cancelOrExpireBytes: number;
}

export const SLOT04_REPO_COMMIT = 'a2b5cbb1c2ce9dfc17e81a65d671024a1751c760';
export const SLOT04_REPO_BASE = `https://github.com/patrickdugan/TradeLayer-Rust/blob/${SLOT04_REPO_COMMIT}`;

export const SLOT04_PINS = {
  policyVersion: 'tl-btc-pay-v1',
  slotId: 4,
  proofMagic: 'TLBP',
  snapshotMagic: 'TLRG\\x07',
  escrowPrefix: '~zkb:',
  bitcoinCoreRegtest: '/Satoshi:31.1.0/',
  whirRepo: 'https://github.com/worldfnd/whir',
  whirCommit: '933192ec2f24bff41a6fd7712e367e98137c324a',
  hashPrimitive: 'Keccak',
  decodingRegime: 'Johnson (128-bit provable)',
  powBits: 20,
  startingRate: 4,
  verifierElfSha256: '167293b3394c533bba6ed2309b890020ac1b529ff74c9f48bef02329c55e3b00',
  r1csHash: 'd958122c2ad5ab1653e9508d2fb8812c2d4103b8e195317e473789ba2da9b5e0',
  demoDocUrl: `${SLOT04_REPO_BASE}/docs/BTC_PAY_SLOT04_DEMO.md`,
  manifestUrl: `${SLOT04_REPO_BASE}/docs/BTC_PAY_SLOT04_MANIFEST.json`,
  stdTelemetryUrl: `${SLOT04_REPO_BASE}/docs/TL_BTC_PAY_SLOT04_TELEMETRY.json`,
  zkTelemetryUrl: `${SLOT04_REPO_BASE}/docs/TL_BTC_PAY_SLOT04_ZK_TELEMETRY.json`,
  sourceModuleUrl: `${SLOT04_REPO_BASE}/src/zk_slot04.rs`,
};

export const VERIFIED_TELEMETRY: Record<WhirMode, VerifiedTelemetryProfile> = {
  Standard: {
    mode: 'Standard',
    label: 'Standard (Compact)',
    r1csConstraints: 256373,
    r1csWitnessUsed: 254337,
    r1csWitnessPadded: 262144,
    proofBytes: 102385,
    proofKiB: '99.99 KiB',
    proverMs: 747.1,
    verifierMs: 266.9,
    circuitVkHash: 'a5eeb2fcb3be7e11e22d1277194628e726f7ef1ccd4a4523d5634dc9d32bb995',
    r1csHash: 'd958122c2ad5ab1653e9508d2fb8812c2d4103b8e195317e473789ba2da9b5e0',
    finalMainHash: 'b581f4fbf6bf81fba112cf6ebf79e113ddc4434363e6aa5c30db2828e30dcafb',
    privacyNote: '128-bit provable Johnson bound; btc_txid stays off TradeLayer OP_RETURN via payment_nullifier.',
  },
  ZeroKnowledge: {
    mode: 'ZeroKnowledge',
    label: 'Zero-Knowledge (--zk)',
    r1csConstraints: 256373,
    r1csWitnessUsed: 254337,
    r1csWitnessPadded: 262144,
    proofBytes: 211185,
    proofKiB: '206.24 KiB',
    proverMs: 762.2,
    verifierMs: 271.3,
    circuitVkHash: 'd293ebfebe66dbf0cf47beff433bcad0e7b2d3fc73504f1513da36a966d25b7f',
    r1csHash: 'd958122c2ad5ab1653e9508d2fb8812c2d4103b8e195317e473789ba2da9b5e0',
    finalMainHash: 'e6d1f84adb69b8074da120884477775b9e60c25b9af08bb5f29bfe4b661069fe',
    privacyNote: 'Blinded WHIR witness hides btc_txid, funding inputs, change outputs, and exact satoshi overpayment.',
  },
};

export const SLOT04_WIRE_FRAMES: Slot04WireFrameSpec[] = [
  {
    name: 'BTC_PAY_CREATE',
    txType: 43,
    frameByteHex: '0x2b',
    compactBytes: 68,
    fullBytes: 68,
    role: 'Seller',
    summary: 'Locks sale_amount + bond_amount into ~zkb:<order_id> with expiry_height and policy_hash.',
  },
  {
    name: 'BTC_PAY_ACCEPT',
    txType: 44,
    frameByteHex: '0x2c',
    compactBytes: 7,
    fullBytes: 35,
    role: 'Buyer',
    summary: 'Transitions Open -> Locked; blocks Seller cancel until expiry_height while Buyer pays L1 BTC.',
  },
  {
    name: 'BTC_PAY_COOP_RELEASE',
    txType: 45,
    frameByteHex: '0x2d',
    compactBytes: 7,
    fullBytes: 35,
    role: 'Seller',
    summary: 'Happy path: releases sale_amount -> Buyer and refunds 100% bond_amount -> Seller (0 ms ZK cost).',
  },
  {
    name: 'BTC_PAY_ZK_CLEAR',
    txType: 46,
    frameByteHex: '0x2e',
    compactBytes: 71,
    fullBytes: 99,
    role: 'Buyer / Relayer',
    summary: 'Unilateral clear via Spartan-over-WHIR proof; slashes stalled Seller bond and consumes nullifier.',
  },
  {
    name: 'BTC_PAY_CANCEL_OR_EXPIRE',
    txType: 47,
    frameByteHex: '0x2f',
    compactBytes: 7,
    fullBytes: 35,
    role: 'Seller',
    summary: 'Refunds sale + bond strictly if Open (Canceled) or Locked past expiry_height (Expired).',
  },
];

export const ADVERSARIAL_CONTROLS: AdversarialControlRecord[] = [
  {
    id: 1,
    name: 'Double-Claim BTC Replay',
    attackVector: 'Reusing a settled payment_nullifier on a second order',
    rejectReason: 'nullifier_already_consumed',
    drift: '0 atoms / 0 hash drift',
  },
  {
    id: 2,
    name: 'Forged Private Block Header',
    attackVector: 'Proof anchored to an unconfirmed or fake block hash',
    rejectReason: 'unanchored_block_hash',
    drift: '0 atoms / 0 hash drift',
  },
  {
    id: 3,
    name: 'Cross-Slot Proof Substitution',
    attackVector: 'Submitting Slot 0x01 (TLW1) or Slot 0x03 (TLWI) proofs to Slot 0x04',
    rejectReason: 'verifier_rejected',
    drift: '0 atoms / 0 hash drift',
  },
  {
    id: 4,
    name: 'Missing Sidecar Bundle',
    attackVector: 'Broadcasting BTC_PAY_ZK_CLEAR without staged proof/manifest',
    rejectReason: 'missing_bundle',
    drift: '0 atoms / 0 hash drift',
  },
  {
    id: 5,
    name: 'Cross-Network Replay',
    attackVector: 'Submitting a Testnet4 (TST4) policy/proof on Regtest (REGT)',
    rejectReason: 'wrong_network',
    drift: '0 atoms / 0 hash drift',
  },
  {
    id: 6,
    name: 'Pre-Order Historical BTC Tx',
    attackVector: 'Proving an older BTC payment mined before order creation',
    rejectReason: 'payment_before_order_creation',
    drift: '0 atoms / 0 hash drift',
  },
];

// Compact pure-TypeScript FIPS 180-4 SHA-256 (synchronous, zero external dependencies).
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const len = data.length;
  const totalLen = Math.ceil((len + 9) / 64) * 64;
  const buf = new Uint8Array(totalLen);
  buf.set(data);
  buf[len] = 0x80;
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  const dv = new DataView(buf.buffer);
  dv.setUint32(totalLen - 8, bitLenHi, false);
  dv.setUint32(totalLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = dv.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => odv.setUint32(idx * 4, val, false));
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  const len = Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function u32Be(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, Math.max(0, Math.floor(n)) >>> 0, false);
  return b;
}

function u32Le(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, Math.max(0, Math.floor(n)) >>> 0, true);
  return b;
}

function u64Be(n: number): Uint8Array {
  const safe = Math.max(0, Math.floor(Number.isFinite(n) ? n : 0));
  const hi = Math.floor(safe / 0x100000000) >>> 0;
  const lo = safe >>> 0;
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, hi, false);
  dv.setUint32(4, lo, false);
  return b;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function wrapOpReturnScript(payload: Uint8Array): Uint8Array {
  if (payload.length <= 75) {
    return concatBytes([new Uint8Array([0x6a, payload.length]), payload]);
  }
  return concatBytes([new Uint8Array([0x6a, 0x4c, payload.length]), payload]);
}

@Injectable({
  providedIn: 'root',
})
export class Slot04BtcPayService {
  readonly pins = SLOT04_PINS;
  readonly telemetry = VERIFIED_TELEMETRY;
  readonly wireFrames = SLOT04_WIRE_FRAMES;
  readonly adversarialControls = ADVERSARIAL_CONTROLS;

  computeBondSplit(
    bondAmount: number,
    bondSlashBps: number,
    sellerDefaulted: boolean
  ): { bondToBuyer: number; bondToSeller: number } {
    const safeBond = Math.max(0, Math.floor(bondAmount));
    const safeBps = Math.max(0, Math.min(10000, Math.floor(bondSlashBps)));
    if (!sellerDefaulted || safeBps === 0) {
      return { bondToBuyer: 0, bondToSeller: safeBond };
    }
    const bondToBuyer = Math.min(safeBond, Math.floor((safeBond * safeBps) / 10000));
    return { bondToBuyer, bondToSeller: safeBond - bondToBuyer };
  }

  encodeAllFrames(form: Slot04OrderForm): EncodedSlot04Frames {
    const cleanSpk = form.sellerScriptPubKey.replace(/[^0-9a-fA-F]/g, '').toLowerCase();
    const spkBytes = cleanSpk.length >= 2 ? hexToBytes(cleanSpk) : hexToBytes('00147d88cee700ed3bb204b73f0614fe2521d91b9098');
    const spkHex = bytesToHex(spkBytes);
    const spkShaHex = bytesToHex(sha256Bytes(spkBytes));

    const policyJson =
      `{"policy_version":"tl-btc-pay-v1","slot_id":4` +
      `,"network_id":"${form.networkId}"` +
      `,"seller_script_pubkey":"${spkHex}"` +
      `,"seller_script_sha256":"${spkShaHex}"` +
      `,"required_sats":${Math.max(1, Math.floor(form.requiredSats))}` +
      `,"min_confirmations":${Math.max(1, Math.floor(form.minConfirmations))}` +
      `,"max_tx_sha_blocks":4,"max_merkle_depth":8` +
      `,"whir_mode":"${form.whirMode}","whir_pow_bits":20,"whir_starting_rate":4` +
      `,"coop_grace_blocks":${Math.max(0, Math.floor(form.coopGraceBlocks))}` +
      `,"bond_slash_bps":${Math.max(0, Math.min(10000, Math.floor(form.bondSlashBps)))}` +
      `}`;

    const policyHash = sha256Bytes(utf8Bytes(policyJson));

    // payment_nullifier = SHA256("TL_BTC_PAY_NULL_V1\0" || btc_txid_internal || vout_le4)
    const txidDisp = hexToBytes(form.paymentTxidHex.padEnd(64, '0').slice(0, 64));
    const txidInternal = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      txidInternal[i] = txidDisp[31 - i] ?? 0;
    }
    const nullPreimage = concatBytes([
      utf8Bytes('TL_BTC_PAY_NULL_V1\0'),
      txidInternal,
      u32Le(form.paymentVout),
    ]);
    const paymentNullifier = sha256Bytes(nullPreimage);

    const bundlePreimage = concatBytes([
      utf8Bytes('tl-btc-pay-bundle-v1:'),
      policyHash,
      paymentNullifier,
      u32Be(form.orderSeqId),
    ]);
    const bundleHash = sha256Bytes(bundlePreimage);

    const tl = new Uint8Array([0x74, 0x6c]); // "tl"
    const seqBytes = u32Be(Math.max(1, form.orderSeqId));

    // 0x2b BTC_PAY_CREATE (68 B)
    const createFrame = concatBytes([
      tl,
      new Uint8Array([0x2b]),
      u32Be(Math.max(1, form.salePropertyId)),
      u64Be(Math.max(1, form.saleAmount)),
      u32Be(Math.max(1, form.bondPropertyId)),
      u64Be(Math.max(1, form.bondAmount)),
      u64Be(Math.max(1, form.expiryHeight)),
      new Uint8Array([0x04]),
      policyHash,
    ]);

    // 0x2c BTC_PAY_ACCEPT (7 B compact)
    const acceptFrame = concatBytes([tl, new Uint8Array([0x2c]), seqBytes]);

    // 0x2d BTC_PAY_COOP_RELEASE (7 B compact)
    const coopReleaseFrame = concatBytes([tl, new Uint8Array([0x2d]), seqBytes]);

    // 0x2e BTC_PAY_ZK_CLEAR (71 B compact)
    const zkClearFrame = concatBytes([
      tl,
      new Uint8Array([0x2e]),
      seqBytes,
      paymentNullifier,
      bundleHash,
    ]);

    // 0x2f BTC_PAY_CANCEL_OR_EXPIRE (7 B compact)
    const cancelOrExpireFrame = concatBytes([tl, new Uint8Array([0x2f]), seqBytes]);

    return {
      policyJson,
      policyHashHex: bytesToHex(policyHash),
      paymentNullifierHex: bytesToHex(paymentNullifier),
      bundleHashHex: bytesToHex(bundleHash),
      createHex: bytesToHex(createFrame),
      createBytes: createFrame.length,
      createOpReturnHex: bytesToHex(wrapOpReturnScript(createFrame)),
      acceptHex: bytesToHex(acceptFrame),
      acceptBytes: acceptFrame.length,
      coopReleaseHex: bytesToHex(coopReleaseFrame),
      coopReleaseBytes: coopReleaseFrame.length,
      zkClearHex: bytesToHex(zkClearFrame),
      zkClearBytes: zkClearFrame.length,
      zkClearOpReturnHex: bytesToHex(wrapOpReturnScript(zkClearFrame)),
      cancelOrExpireHex: bytesToHex(cancelOrExpireFrame),
      cancelOrExpireBytes: cancelOrExpireFrame.length,
    };
  }
}
