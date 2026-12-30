import { Injectable } from '@angular/core';
import { WhirMode } from './slot04-btc-pay.service';

export interface RsiDagNode {
  id: number;
  name: string;
  role: string;
  parent0: number; // 255 = root
  parent1: number; // 255 = none
  minScoreQ: number;
}

export interface RsiAxisSpec {
  name: string;
  label: string;
  weight: number;
  peak1: number;
  peak2: number;
  linearTilt: number;
  center: number;
  floorQ: number;
  dagNodeLink: number;
}

export interface RsiCrossTerm {
  i: number;
  j: number;
  coeff: number;
}

export interface RsiParetoBaseline {
  label: string;
  scoresQ: number[];
}

export type RsiNeighborhoodKind = 'moore' | 'axial_plus_pair';

export interface RsiSurfaceSpec {
  dim: number;
  slug: string;
  title: string;
  gridSize: number;
  baseOffset: number;
  axisCap: number;
  minPeakScore: number;
  strictMargin: number;
  neighborhood: RsiNeighborhoodKind;
  neighborCount: number;
  axes: RsiAxisSpec[];
  crossTerms: RsiCrossTerm[];
  paretoBaselines: RsiParetoBaseline[];
  hullWeights: number[];
  minHullScore: number;
  payoutBase: number;
  payoutBonusDiv: number;
  payoutMax: number;
}

export interface RsiBenchmarkRow {
  dim: number;
  slug: string;
  neighbors: number;
  neighborhoodLabel: string;
  nodes: number;
  r1csUsed: number;
  r1csPadded: number;
  mode: WhirMode;
  proofBytes: number;
  proofKiB: string;
  proverMs: number;
  verifierMs: number;
  peakScore: number;
  minNeighborGap: number;
  payoutAtoms: number;
  circuitVkHash: string;
  r1csHash: string;
  dagSpecHash: string;
  policyHash: string;
}

export interface RsiEvaluationResult {
  validLocalMax: boolean;
  validDag: boolean;
  validPareto: boolean;
  allValid: boolean;
  peakScore: number;
  minNeighborGap: number;
  maxNeighborScore: number;
  failingOffset: number[] | null;
  neighborsChecked: number;
  dagSpecHashHex: string;
  nodeHashesHex: string[];
  taskGraphRootHex: string;
  paretoObjectivesQ: number[];
  baselineBeats: { label: string; beats: boolean; winAxis: string; margin: number }[];
  hullScore: number;
  hullPass: boolean;
  payoutAtoms: number;
  jobNullifierHex: string;
  failureReason: string | null;
}

export interface EncodedSlot05Frames {
  policyHashHex: string;
  dagSpecHashHex: string;
  taskGraphRootHex: string;
  jobNullifierHex: string;
  bundleHashHex: string;
  createHex: string;
  createBytes: number;
  claimHex: string;
  claimBytes: number;
  settleHex: string;
  settleBytes: number;
  closeHex: string;
  closeBytes: number;
}

export interface Slot05WireSpec {
  name: string;
  txType: number;
  frameByteHex: string;
  compactBytes: number;
  fullBytes: number;
  actor: string;
  summary: string;
}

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

function sha256Bytes(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8;
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64;
  const buf = new Uint8Array(paddedLen);
  buf.set(input);
  buf[input.length] = 0x80;
  const view = new DataView(buf.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);

  for (let off = 0; off < paddedLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => outView.setUint32(idx * 4, val, false));
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function fromHex(hex: string, expectedLen?: number): Uint8Array {
  const clean = hex.trim().toLowerCase().replace(/^0x/, '');
  const len = expectedLen ?? Math.floor(clean.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len && i * 2 + 1 < clean.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}

function u16be(v: number): number[] {
  const n = Math.max(0, Math.floor(v)) & 0xffff;
  return [(n >>> 8) & 0xff, n & 0xff];
}

function u32be(v: number): number[] {
  const n = Math.max(0, Math.floor(v)) >>> 0;
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u64be(v: number): number[] {
  const safe = Math.max(0, Math.floor(v));
  const hi = Math.floor(safe / 0x100000000);
  const lo = safe >>> 0;
  return [...u32be(hi), ...u32be(lo)];
}

export const SLOT05_REPO_BRANCH = 'feat/rsi-challenge-zk-slot05';
export const SLOT05_REPO_BASE = `https://github.com/patrickdugan/TradeLayer-Rust/blob/${SLOT05_REPO_BRANCH}`;

@Injectable({ providedIn: 'root' })
export class Slot05RsiChallengeService {
  public readonly pins = {
    slotId: 5,
    policyVersion: 'tl-rsi-challenge-v1',
    proofMagic: 'TLRC',
    snapshotMagic: 'TLRG\\x08',
    custodyPrefix: '~zkr:',
    whirCommit: '933192ec2f24bff41a6fd7712e367e98137c324a',
    securityBits: 128,
    powBits: 20,
    verifierBinSha256: '0f00c197235306a63726f69b52240cae80b11be1e43b5f63a142079fd01fb6ca',
    demoDocUrl: `${SLOT05_REPO_BASE}/docs/RSI_CHALLENGE_SLOT05_DEMO.md`,
    benchJsonUrl: `${SLOT05_REPO_BASE}/docs/TL_RSI_CHALLENGE_SLOT05_BENCHMARKS.json`,
    sourceModuleUrl: `${SLOT05_REPO_BASE}/src/zk_slot05.rs`,
    bridgeScriptUrl: `${SLOT05_REPO_BASE}/scripts/bridge_compactrsi_slot05.py`,
  };

  public readonly dagNodes: RsiDagNode[] = [
    { id: 0, name: 'ingest-preflight-g_inf', role: 'N<params>_D<tokens> & data provenance gate', parent0: 255, parent1: 255, minScoreQ: 8000 },
    { id: 1, name: 'train-looped-core', role: 'Weight-shared recurrent core & Muon-hybrid run', parent0: 0, parent1: 255, minScoreQ: 8400 },
    { id: 2, name: 'bpd-spectral-probe', role: 'Contraction norm <= 1.02 & 50% BPD deflation', parent0: 1, parent1: 255, minScoreQ: 8800 },
    { id: 3, name: 'pareto-localmax-certify', role: 'Merges nodes 1+2 into ND local-max + Pareto sink', parent0: 1, parent1: 2, minScoreQ: 9000 },
  ];

  public readonly surfaces: Record<number, RsiSurfaceSpec> = {
    3: {
      dim: 3,
      slug: 'CH-01-looped-3d-moore26',
      title: '3D Dual-Plane Density Local Maxima (26 Moore Neighbors)',
      gridSize: 24,
      baseOffset: 10_000_000,
      axisCap: 1_000_000,
      minPeakScore: 21_980_000,
      strictMargin: 1,
      neighborhood: 'moore',
      neighborCount: 26,
      axes: [
        { name: 'capability_per_flop', label: 'Capability / FLOP', weight: 4, peak1: 6, peak2: 18, linearTilt: 650, center: 12, floorQ: 990_000, dagNodeLink: 1 },
        { name: 'deflation_quality', label: 'BPD Deflation Quality', weight: 3, peak1: 5, peak2: 17, linearTilt: -420, center: 11, floorQ: 990_000, dagNodeLink: 2 },
        { name: 'loop_stability_4k', label: 'K -> 4K Carry Stability', weight: 5, peak1: 7, peak2: 19, linearTilt: 510, center: 13, floorQ: 990_000, dagNodeLink: 3 },
      ],
      crossTerms: [
        { i: 0, j: 1, coeff: 140 },
        { i: 1, j: 2, coeff: -110 },
        { i: 0, j: 2, coeff: 165 },
      ],
      paretoBaselines: [
        { label: 'scratch_small', scoresQ: [1_007_800, 1_007_200, 1_007_500] },
        { label: 'kl_distilled', scoresQ: [1_008_100, 1_007_900, 1_007_600] },
        { label: 'native_ptq', scoresQ: [1_007_600, 1_008_200, 1_007_900] },
        { label: 'dense_m0', scoresQ: [1_008_300, 1_007_700, 1_008_100] },
      ],
      hullWeights: [3, 2, 3],
      minHullScore: 8_050_000,
      payoutBase: 2500,
      payoutBonusDiv: 20,
      payoutMax: 5000,
    },
    4: {
      dim: 4,
      slug: 'CH-04-pareto-4d-moore80',
      title: '4D CompactRSI Skyline Local Maxima (80 Moore Neighbors)',
      gridSize: 24,
      baseOffset: 10_000_000,
      axisCap: 1_000_000,
      minPeakScore: 25_980_000,
      strictMargin: 1,
      neighborhood: 'moore',
      neighborCount: 80,
      axes: [
        { name: 'capability_per_flop', label: 'Capability / FLOP', weight: 4, peak1: 6, peak2: 18, linearTilt: 600, center: 12, floorQ: 990_000, dagNodeLink: 1 },
        { name: 'deflation_quality', label: 'BPD Deflation Quality', weight: 3, peak1: 5, peak2: 17, linearTilt: -380, center: 11, floorQ: 990_000, dagNodeLink: 2 },
        { name: 'loop_stability_4k', label: 'K -> 4K Carry Stability', weight: 5, peak1: 7, peak2: 19, linearTilt: 480, center: 13, floorQ: 990_000, dagNodeLink: 3 },
        { name: 'inv_memory_footprint', label: 'Inverse Unique Params', weight: 4, peak1: 6, peak2: 16, linearTilt: 320, center: 11, floorQ: 990_000, dagNodeLink: 0 },
      ],
      crossTerms: [
        { i: 0, j: 1, coeff: 120 },
        { i: 1, j: 2, coeff: -95 },
        { i: 0, j: 3, coeff: 135 },
        { i: 2, j: 3, coeff: -80 },
      ],
      paretoBaselines: [
        { label: 'scratch_small', scoresQ: [1_007_800, 1_007_200, 1_007_500, 1_007_400] },
        { label: 'kl_distilled', scoresQ: [1_008_100, 1_007_900, 1_007_600, 1_007_600] },
        { label: 'native_ptq', scoresQ: [1_007_600, 1_008_200, 1_007_900, 1_007_700] },
        { label: 'dense_m0', scoresQ: [1_008_300, 1_007_700, 1_008_100, 1_007_500] },
      ],
      hullWeights: [3, 2, 3, 2],
      minHullScore: 10_050_000,
      payoutBase: 2500,
      payoutBonusDiv: 20,
      payoutMax: 5000,
    },
    5: {
      dim: 5,
      slug: 'CH-05-manifold-5d-moore242',
      title: '5D Coupled Manifold Local Maxima (242 Moore Neighbors)',
      gridSize: 24,
      baseOffset: 10_000_000,
      axisCap: 1_000_000,
      minPeakScore: 28_980_000,
      strictMargin: 1,
      neighborhood: 'moore',
      neighborCount: 242,
      axes: [
        { name: 'capability_per_flop', label: 'Capability / FLOP', weight: 4, peak1: 6, peak2: 18, linearTilt: 550, center: 12, floorQ: 990_000, dagNodeLink: 1 },
        { name: 'deflation_quality', label: 'BPD Deflation Quality', weight: 3, peak1: 5, peak2: 17, linearTilt: -340, center: 11, floorQ: 990_000, dagNodeLink: 2 },
        { name: 'loop_stability_4k', label: 'K -> 4K Carry Stability', weight: 5, peak1: 7, peak2: 19, linearTilt: 460, center: 13, floorQ: 990_000, dagNodeLink: 3 },
        { name: 'inv_memory_footprint', label: 'Inverse Unique Params', weight: 4, peak1: 6, peak2: 16, linearTilt: 310, center: 11, floorQ: 990_000, dagNodeLink: 0 },
        { name: 'router_entropy_margin', label: 'Router Entropy Margin', weight: 3, peak1: 8, peak2: 18, linearTilt: -260, center: 13, floorQ: 990_000, dagNodeLink: 2 },
      ],
      crossTerms: [
        { i: 0, j: 1, coeff: 115 },
        { i: 1, j: 2, coeff: -90 },
        { i: 0, j: 3, coeff: 125 },
        { i: 2, j: 4, coeff: 105 },
        { i: 3, j: 4, coeff: -75 },
      ],
      paretoBaselines: [
        { label: 'scratch_small', scoresQ: [1_007_800, 1_007_200, 1_007_500, 1_007_400, 1_007_200] },
        { label: 'kl_distilled', scoresQ: [1_008_100, 1_007_900, 1_007_600, 1_007_600, 1_007_400] },
        { label: 'native_ptq', scoresQ: [1_007_600, 1_008_200, 1_007_900, 1_007_700, 1_007_500] },
        { label: 'dense_m0', scoresQ: [1_008_300, 1_007_700, 1_008_100, 1_007_500, 1_007_800] },
      ],
      hullWeights: [3, 2, 3, 2, 2],
      minHullScore: 12_050_000,
      payoutBase: 2500,
      payoutBonusDiv: 20,
      payoutMax: 5000,
    },
    6: {
      dim: 6,
      slug: 'CH-06-highdim-6d-axial72',
      title: '6D High-Dim Coupled Benchmark (72 Axial+Pair Neighbors)',
      gridSize: 24,
      baseOffset: 10_000_000,
      axisCap: 1_000_000,
      minPeakScore: 32_980_000,
      strictMargin: 1,
      neighborhood: 'axial_plus_pair',
      neighborCount: 72,
      axes: [
        { name: 'capability_per_flop', label: 'Capability / FLOP', weight: 4, peak1: 6, peak2: 18, linearTilt: 520, center: 12, floorQ: 990_000, dagNodeLink: 1 },
        { name: 'deflation_quality', label: 'BPD Deflation Quality', weight: 3, peak1: 5, peak2: 17, linearTilt: -320, center: 11, floorQ: 990_000, dagNodeLink: 2 },
        { name: 'loop_stability_4k', label: 'K -> 4K Carry Stability', weight: 5, peak1: 7, peak2: 19, linearTilt: 450, center: 13, floorQ: 990_000, dagNodeLink: 3 },
        { name: 'inv_memory_footprint', label: 'Inverse Unique Params', weight: 4, peak1: 6, peak2: 16, linearTilt: 300, center: 11, floorQ: 990_000, dagNodeLink: 0 },
        { name: 'router_entropy_margin', label: 'Router Entropy Margin', weight: 3, peak1: 8, peak2: 18, linearTilt: -240, center: 13, floorQ: 990_000, dagNodeLink: 2 },
        { name: 'abstain_calibration', label: 'Justified Abstain F1', weight: 4, peak1: 5, peak2: 15, linearTilt: 290, center: 10, floorQ: 990_000, dagNodeLink: 3 },
      ],
      crossTerms: [
        { i: 0, j: 1, coeff: 110 },
        { i: 1, j: 2, coeff: -85 },
        { i: 0, j: 3, coeff: 120 },
        { i: 2, j: 4, coeff: 95 },
        { i: 3, j: 5, coeff: 88 },
        { i: 4, j: 5, coeff: -70 },
      ],
      paretoBaselines: [
        { label: 'scratch_small', scoresQ: [1_007_800, 1_007_200, 1_007_500, 1_007_400, 1_007_200, 1_007_500] },
        { label: 'kl_distilled', scoresQ: [1_008_100, 1_007_900, 1_007_600, 1_007_600, 1_007_400, 1_007_700] },
        { label: 'native_ptq', scoresQ: [1_007_600, 1_008_200, 1_007_900, 1_007_700, 1_007_500, 1_007_800] },
        { label: 'dense_m0', scoresQ: [1_008_300, 1_007_700, 1_008_100, 1_007_500, 1_007_800, 1_008_000] },
      ],
      hullWeights: [3, 2, 3, 2, 2, 2],
      minHullScore: 14_050_000,
      payoutBase: 2500,
      payoutBonusDiv: 20,
      payoutMax: 5000,
    },
  };

  /** Real measured `tl-rsi-challenge bench` telemetry (worldfnd/whir @ 933192ec, 128-bit Keccak-Johnson). */
  public readonly benchmarks: RsiBenchmarkRow[] = [
    { dim: 3, slug: 'CH-01-looped-3d-moore26', neighbors: 26, neighborhoodLabel: '3^3-1 Moore', nodes: 4, r1csUsed: 231_224, r1csPadded: 262_144, mode: 'Standard', proofBytes: 102_995, proofKiB: '100.58 KiB', proverMs: 13490.3, verifierMs: 1058.5, peakScore: 22_025_754, minNeighborGap: 289, payoutAtoms: 4787, circuitVkHash: '3ed58c6191997cd595c7be9d3a10873dec7b19b3b2f9cc5f33dfe368a4d56ee4', r1csHash: 'd9283cf10db1753ae68d25f5b3545864c350cd0f9e8a5f0ceac65317c65c3cb8', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: '7c4f66aa15f2ddd7bb7644fbcc972340dfcd56cf0b70802faa21a376113fe334' },
    { dim: 3, slug: 'CH-01-looped-3d-moore26', neighbors: 26, neighborhoodLabel: '3^3-1 Moore', nodes: 4, r1csUsed: 231_224, r1csPadded: 262_144, mode: 'ZeroKnowledge', proofBytes: 210_835, proofKiB: '205.89 KiB', proverMs: 12176.4, verifierMs: 546.2, peakScore: 22_025_754, minNeighborGap: 289, payoutAtoms: 4787, circuitVkHash: '85992f3ff2fb24c0c9d10e2a88740da6fd4aa93aa703da9b0b1f8548137eb0ae', r1csHash: 'd9283cf10db1753ae68d25f5b3545864c350cd0f9e8a5f0ceac65317c65c3cb8', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: '1420ed49901ed81abb5e49943af51a4ca8508cc3afce25484b5d36239d404183' },
    { dim: 4, slug: 'CH-04-pareto-4d-moore80', neighbors: 80, neighborhoodLabel: '3^4-1 Moore', nodes: 4, r1csUsed: 234_039, r1csPadded: 262_144, mode: 'Standard', proofBytes: 103_251, proofKiB: '100.83 KiB', proverMs: 6021.0, verifierMs: 423.5, peakScore: 26_030_113, minNeighborGap: 75, payoutAtoms: 5000, circuitVkHash: 'e06a8452c4abf33ee0bc88a19f3b8a30bebb2fd6d010dbfad582aa9bf73a0f95', r1csHash: '12c018482306e6cf0ee26b08b993e039768483cbade3479a2ebd2f1d20f5c201', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: '73e39c65250ce5abdda3ce0939c60b8a39f169e5397b340d444dbbb7ab424208' },
    { dim: 4, slug: 'CH-04-pareto-4d-moore80', neighbors: 80, neighborhoodLabel: '3^4-1 Moore', nodes: 4, r1csUsed: 234_039, r1csPadded: 262_144, mode: 'ZeroKnowledge', proofBytes: 211_635, proofKiB: '206.67 KiB', proverMs: 14047.2, verifierMs: 1319.1, peakScore: 26_030_113, minNeighborGap: 75, payoutAtoms: 5000, circuitVkHash: 'cf7db0331103647f7b5d4c4b42611acc97414e339b3daa55fb1afc85591956b1', r1csHash: '12c018482306e6cf0ee26b08b993e039768483cbade3479a2ebd2f1d20f5c201', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: 'ccdcbcc16bbe3bc275ce6a06361236dd931a65a519d7a3aa0e31cf197ed94520' },
    { dim: 5, slug: 'CH-05-manifold-5d-moore242', neighbors: 242, neighborhoodLabel: '3^5-1 Moore', nodes: 4, r1csUsed: 243_008, r1csPadded: 262_144, mode: 'Standard', proofBytes: 102_195, proofKiB: '99.80 KiB', proverMs: 11790.0, verifierMs: 806.9, peakScore: 29_030_150, minNeighborGap: 35, payoutAtoms: 5000, circuitVkHash: '97ec8f4d504bfa7f83fa1c7f23d8a4638e5eaf3dd0cac080a80c57a5f182ca41', r1csHash: '7c2751ff304caec021623e700beebc591e4cb51f1777fcfd132ad2cc4348b520', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: 'e5af24cf4814123737e5d23f5aee20f2ede69005506369edd01875606d25fa84' },
    { dim: 5, slug: 'CH-05-manifold-5d-moore242', neighbors: 242, neighborhoodLabel: '3^5-1 Moore', nodes: 4, r1csUsed: 243_008, r1csPadded: 262_144, mode: 'ZeroKnowledge', proofBytes: 211_475, proofKiB: '206.52 KiB', proverMs: 6154.0, verifierMs: 308.8, peakScore: 29_030_150, minNeighborGap: 35, payoutAtoms: 5000, circuitVkHash: '06b628f2b9b309cdcf17b9d7af1574f1e5e8f2bfa0d0026c86709f4fccd1b56c', r1csHash: '7c2751ff304caec021623e700beebc591e4cb51f1777fcfd132ad2cc4348b520', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: 'a69c36273a4d891a368d78f61dd9792a5d577d7cf9c45eaa6fc1f3d77c258b3d' },
    { dim: 6, slug: 'CH-06-highdim-6d-axial72', neighbors: 72, neighborhoodLabel: 'Axial+Pair', nodes: 4, r1csUsed: 234_341, r1csPadded: 262_144, mode: 'Standard', proofBytes: 102_323, proofKiB: '99.92 KiB', proverMs: 4413.0, verifierMs: 422.0, peakScore: 33_035_924, minNeighborGap: 130, payoutAtoms: 5000, circuitVkHash: '507d2c9ed945dacc7a5a31479a5971f34ade07b6d02748f7fcce8fa09252b68a', r1csHash: 'c574dbcce73b134f0a52dfae0f441e7c900d032ae2e421024e0a8c8acb72ba98', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: 'dc084429c00ff310cdf61b25e00b6174a9f59712a61e6688bfca8eed2db4c555' },
    { dim: 6, slug: 'CH-06-highdim-6d-axial72', neighbors: 72, neighborhoodLabel: 'Axial+Pair', nodes: 4, r1csUsed: 234_341, r1csPadded: 262_144, mode: 'ZeroKnowledge', proofBytes: 212_563, proofKiB: '207.58 KiB', proverMs: 3235.0, verifierMs: 246.2, peakScore: 33_035_924, minNeighborGap: 130, payoutAtoms: 5000, circuitVkHash: '1c933acf71abfa44cef3de858321cb3674e8a9fa95df1922a9ef85e20bb02c32', r1csHash: 'c574dbcce73b134f0a52dfae0f441e7c900d032ae2e421024e0a8c8acb72ba98', dagSpecHash: '56e8c7d91ebe389082037e96de0eb91334e069de11c37621a27f7d85959b9e2a', policyHash: 'b34f347a828a0ebcc826d543b3fafb3ee61578b8db509b922bf9c4fb6236a3ea' },
  ];

  public readonly wireSpecs: Slot05WireSpec[] = [
    { name: 'RSI_CHALLENGE_CREATE', txType: 48, frameByteHex: '0x30', compactBytes: 71, fullBytes: 71, actor: 'Sponsor', summary: 'Locks token bounty into ~zkr:<id>, pins worker bond, max claims, dim (3..=8), expiry & policy_hash.' },
    { name: 'RSI_JOB_CLAIM', txType: 49, frameByteHex: '0x31', compactBytes: 39, fullBytes: 67, actor: 'Researcher', summary: 'Stakes worker bond & job_commitment into ~zkr:<id>; blocks Sponsor early close during claim lease.' },
    { name: 'RSI_JOB_SETTLE', txType: 50, frameByteHex: '0x32', compactBytes: 71, fullBytes: 99, actor: 'Relayer / Worker', summary: 'Verifies TLRC 128-bit Keccak-WHIR proof (DAG + ND local max + Pareto), consumes nullifier & pays tokens.' },
    { name: 'RSI_CHALLENGE_CLOSE', txType: 51, frameByteHex: '0x33', compactBytes: 7, fullBytes: 35, actor: 'Sponsor / Anyone*', summary: 'Slashes expired abandoned worker bonds to Sponsor and refunds remaining unspent bounty post-expiry.' },
  ];

  public evaluateSurface(spec: RsiSurfaceSpec, coords: number[]): number {
    let acc = spec.baseOffset;
    for (let d = 0; d < spec.dim; d++) {
      const ax = spec.axes[d];
      const x = coords[d];
      const d1 = x - ax.peak1;
      const d2 = x - ax.peak2;
      const quartic = d1 * d1 * d2 * d2;
      acc += ax.weight * (spec.axisCap - quartic) + ax.linearTilt * x;
    }
    for (const ct of spec.crossTerms) {
      const xi = coords[ct.i] - spec.axes[ct.i].center;
      const xj = coords[ct.j] - spec.axes[ct.j].center;
      acc += ct.coeff * xi * xj;
    }
    return acc;
  }

  public enumerateOffsets(spec: RsiSurfaceSpec): number[][] {
    const out: number[][] = [];
    if (spec.neighborhood === 'moore') {
      const total = Math.pow(3, spec.dim);
      for (let code = 0; code < total; code++) {
        let rem = code;
        const v: number[] = new Array(spec.dim);
        let allZero = true;
        for (let d = 0; d < spec.dim; d++) {
          const digit = (rem % 3) - 1;
          rem = Math.floor(rem / 3);
          if (digit !== 0) allZero = false;
          v[d] = digit;
        }
        if (!allZero) out.push(v);
      }
      return out;
    }
    for (let i = 0; i < spec.dim; i++) {
      for (const s of [-1, 1]) {
        const v = new Array(spec.dim).fill(0);
        v[i] = s;
        out.push(v);
      }
    }
    for (let i = 0; i < spec.dim; i++) {
      for (let j = i + 1; j < spec.dim; j++) {
        for (const si of [-1, 1]) {
          for (const sj of [-1, 1]) {
            const v = new Array(spec.dim).fill(0);
            v[i] = si;
            v[j] = sj;
            out.push(v);
          }
        }
      }
    }
    return out;
  }

  public discoverLocalMaxima(spec: RsiSurfaceSpec, limit = 4): { coords: number[]; score: number; minGap: number }[] {
    const maxI = spec.gridSize - 2;
    const offsets = this.enumerateOffsets(spec);
    const seen = new Set<string>();
    const peaks: { coords: number[]; score: number; minGap: number }[] = [];
    const numSeeds = 1 << spec.dim;
    for (let mask = 0; mask < numSeeds; mask++) {
      let cur = spec.axes.map((ax, idx) =>
        Math.min(maxI, Math.max(1, ((mask >> idx) & 1) === 0 ? ax.peak1 : ax.peak2))
      );
      for (let step = 0; step < 64; step++) {
        let bestVal = this.evaluateSurface(spec, cur);
        let bestNext: number[] | null = null;
        for (const off of offsets) {
          let ok = true;
          const cand = new Array(spec.dim);
          for (let d = 0; d < spec.dim; d++) {
            const n = cur[d] + off[d];
            if (n < 1 || n > maxI) { ok = false; break; }
            cand[d] = n;
          }
          if (!ok) continue;
          const v = this.evaluateSurface(spec, cand);
          if (v > bestVal) { bestVal = v; bestNext = cand; }
        }
        if (bestNext) cur = bestNext; else break;
      }
      const key = cur.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const peakVal = this.evaluateSurface(spec, cur);
      let minGap = Number.MAX_SAFE_INTEGER;
      let isPeak = peakVal >= spec.minPeakScore;
      for (const off of offsets) {
        const nb = cur.map((c, d) => c + off[d]);
        const v = this.evaluateSurface(spec, nb);
        if (peakVal < v + spec.strictMargin) { isPeak = false; break; }
        minGap = Math.min(minGap, peakVal - v);
      }
      if (isPeak) peaks.push({ coords: cur, score: peakVal, minGap });
    }
    peaks.sort((a, b) => b.score - a.score);
    return peaks.slice(0, limit);
  }

  public computeDagSpecHash(): Uint8Array {
    const parts: number[] = [...utf8('TL_RSI_DAG_SPEC_V1\0'), this.dagNodes.length];
    for (const n of this.dagNodes) {
      const nb = utf8(n.name);
      parts.push(n.id, n.parent0, n.parent1, ...u32be(n.minScoreQ), ...u16be(nb.length), ...nb);
    }
    return sha256Bytes(new Uint8Array(parts));
  }

  public computeJobNullifierHex(challengeIdHex: string, coords: number[]): string {
    const cid = fromHex(challengeIdHex, 32);
    const msg = new Uint8Array(55);
    msg.set(utf8('TL_RSI_NULL_V1\0'), 0);
    msg.set(cid, 15);
    for (let i = 0; i < Math.min(8, coords.length); i++) {
      msg[47 + i] = coords[i] & 0xff;
    }
    return toHex(sha256Bytes(msg));
  }

  public evaluateResearchJob(
    spec: RsiSurfaceSpec,
    coords: number[],
    taskScoresQ: number[],
    challengeIdHex: string
  ): RsiEvaluationResult {
    const dagSpecBytes = this.computeDagSpecHash();
    const dagSpecHashHex = toHex(dagSpecBytes);
    const cidBytes = fromHex(challengeIdHex, 32);

    // 1. Evaluate 4-node DAG SHA-256 chain & score gates
    let validDag = true;
    let failureReason: string | null = null;
    const nodeHashes: Uint8Array[] = [];
    for (let idx = 0; idx < this.dagNodes.length; idx++) {
      const node = this.dagNodes[idx];
      const sc = Math.max(0, Math.floor(taskScoresQ[idx] || 0));
      if (sc < node.minScoreQ && validDag) {
        validDag = false;
        failureReason = `DAG node #${idx} (${node.name}) score ${sc} < gate ${node.minScoreQ}`;
      }
      const p0 = node.parent0 === 255 ? dagSpecBytes : nodeHashes[node.parent0];
      const p1 = node.parent1 === 255 ? dagSpecBytes : nodeHashes[node.parent1];
      const art = sha256Bytes(new Uint8Array([...utf8('TL_RSI_ART_V1:'), ...cidBytes, 0, idx]));
      const msg = new Uint8Array(115);
      msg.set(utf8('TL_RSI_ND_V1'), 0);
      msg[12] = node.id;
      msg[13] = node.parent0;
      msg[14] = node.parent1;
      msg.set(u32be(sc), 15);
      msg.set(p0, 19);
      msg.set(p1, 51);
      msg.set(art, 83);
      nodeHashes.push(sha256Bytes(msg));
    }
    const taskGraphRootHex = toHex(nodeHashes[nodeHashes.length - 1]);

    // 2. Evaluate D-dim local maximum across full neighborhood
    const peakScore = this.evaluateSurface(spec, coords);
    const offsets = this.enumerateOffsets(spec);
    let validLocalMax = peakScore >= spec.minPeakScore;
    let minGap = Number.MAX_SAFE_INTEGER;
    let maxNb = 0;
    let failingOffset: number[] | null = null;
    if (!validLocalMax && !failureReason) {
      failureReason = `Peak score ${peakScore.toLocaleString()} below floor ${spec.minPeakScore.toLocaleString()}`;
    }
    for (const off of offsets) {
      const nb = coords.map((c, d) => c + off[d]);
      const v = this.evaluateSurface(spec, nb);
      if (v > maxNb) maxNb = v;
      const gap = peakScore - v;
      if (gap < minGap) minGap = gap;
      if (gap < spec.strictMargin) {
        validLocalMax = false;
        if (!failingOffset) failingOffset = off;
        if (!failureReason) {
          failureReason = `Not a local maximum: neighbor offset [${off.join(',')}] scores ${v.toLocaleString()} >= ${peakScore.toLocaleString()}`;
        }
      }
    }

    // 3. Evaluate D-dim Pareto Skyline non-dominance + convex-hull lift
    const paretoObjectivesQ = spec.axes.map((ax, d) => {
      const d1 = coords[d] - ax.peak1;
      const d2 = coords[d] - ax.peak2;
      const quartic = d1 * d1 * d2 * d2;
      return Math.max(0, Math.floor(taskScoresQ[ax.dagNodeLink] || 0) + spec.axisCap - quartic);
    });
    let validPareto = true;
    const baselineBeats = spec.paretoBaselines.map((b) => {
      let bestAxis = 0;
      let bestMargin = paretoObjectivesQ[0] - b.scoresQ[0];
      for (let d = 1; d < spec.dim; d++) {
        const m = paretoObjectivesQ[d] - b.scoresQ[d];
        if (m > bestMargin) { bestMargin = m; bestAxis = d; }
      }
      const beats = bestMargin >= 1;
      if (!beats) {
        validPareto = false;
        if (!failureReason) failureReason = `Dominated by Pareto baseline ${b.label}`;
      }
      return { label: b.label, beats, winAxis: spec.axes[bestAxis].label, margin: bestMargin };
    });
    const hullScore = paretoObjectivesQ.reduce((sum, m, d) => sum + m * spec.hullWeights[d], 0);
    const hullPass = hullScore >= spec.minHullScore;
    if (!hullPass) {
      validPareto = false;
      if (!failureReason) failureReason = `Convex-hull lift ${hullScore.toLocaleString()} < ${spec.minHullScore.toLocaleString()}`;
    }

    const lift = Math.max(0, peakScore - spec.minPeakScore);
    const payoutAtoms = Math.min(spec.payoutMax, spec.payoutBase + Math.floor(lift / spec.payoutBonusDiv));
    const jobNullifierHex = this.computeJobNullifierHex(challengeIdHex, coords);

    return {
      validLocalMax,
      validDag,
      validPareto,
      allValid: validLocalMax && validDag && validPareto,
      peakScore,
      minNeighborGap: minGap,
      maxNeighborScore: maxNb,
      failingOffset,
      neighborsChecked: offsets.length,
      dagSpecHashHex,
      nodeHashesHex: nodeHashes.map(toHex),
      taskGraphRootHex,
      paretoObjectivesQ,
      baselineBeats,
      hullScore,
      hullPass,
      payoutAtoms,
      jobNullifierHex,
      failureReason,
    };
  }

  public encodeSlot05Frames(params: {
    challengeSeqId: number;
    bountyPropId: number;
    bountyAmount: number;
    bondPropId: number;
    workerBondAmount: number;
    expiryHeight: number;
    maxClaims: number;
    dim: number;
    policyHashHex: string;
    dagSpecHashHex: string;
    taskGraphRootHex: string;
    jobNullifierHex: string;
    workerAddress: string;
  }): EncodedSlot05Frames {
    const policyHash = fromHex(params.policyHashHex, 32);
    const jobNullifier = fromHex(params.jobNullifierHex, 32);
    const jobCommit = sha256Bytes(utf8(`commit:${params.workerAddress}:${params.jobNullifierHex}`));
    const bundleHash = sha256Bytes(
      utf8(`bundle:${params.policyHashHex}:${params.taskGraphRootHex}:${params.jobNullifierHex}:${params.workerAddress}`)
    );

    const createBytes = new Uint8Array([
      0x74, 0x6c, 0x30,
      ...u32be(params.bountyPropId),
      ...u64be(params.bountyAmount),
      ...u32be(params.bondPropId),
      ...u64be(params.workerBondAmount),
      ...u64be(params.expiryHeight),
      ...u16be(params.maxClaims),
      params.dim & 0xff,
      0x05,
      ...policyHash,
    ]);
    const claimBytes = new Uint8Array([0x74, 0x6c, 0x31, ...u32be(params.challengeSeqId), ...jobCommit]);
    const settleBytes = new Uint8Array([
      0x74, 0x6c, 0x32,
      ...u32be(params.challengeSeqId),
      ...jobNullifier,
      ...bundleHash,
    ]);
    const closeBytes = new Uint8Array([0x74, 0x6c, 0x33, ...u32be(params.challengeSeqId)]);

    return {
      policyHashHex: toHex(policyHash),
      dagSpecHashHex: params.dagSpecHashHex,
      taskGraphRootHex: params.taskGraphRootHex,
      jobNullifierHex: toHex(jobNullifier),
      bundleHashHex: toHex(bundleHash),
      createHex: toHex(createBytes),
      createBytes: createBytes.length,
      claimHex: toHex(claimBytes),
      claimBytes: claimBytes.length,
      settleHex: toHex(settleBytes),
      settleBytes: settleBytes.length,
      closeHex: toHex(closeBytes),
      closeBytes: closeBytes.length,
    };
  }
}
