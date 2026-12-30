import { Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import { WhirMode } from 'src/app/@core/services/slot04-btc-pay.service';
import {
  EncodedSlot05Frames,
  RsiBenchmarkRow,
  RsiEvaluationResult,
  RsiSurfaceSpec,
  Slot05RsiChallengeService,
} from 'src/app/@core/services/slot05-rsi-challenge.service';

interface SandboxChallenge {
  seqId: number;
  slug: string;
  dim: number;
  neighbors: number;
  whirMode: WhirMode;
  bountyTotal: number;
  bountyRemaining: number;
  workerBond: number;
  maxClaims: number;
  completedJobs: number;
  expiryHeight: number;
  status: 'open' | 'completed' | 'closed';
  activeClaimWorker: string | null;
  claimExpiryHeight: number | null;
  bestPeakScore: number;
  slashedBonds: number;
  policyHash: string;
  challengeId: string;
}

interface SandboxReceipt {
  height: number;
  frame: string;
  ok: boolean;
  reason: string;
  detail: string;
}

interface HeatmapCell {
  x0: number;
  x1: number;
  score: number;
  isCenter: boolean;
  isHigher: boolean;
  intensity: number;
}

@Component({
  selector: 'tl-rsi-challenges-page',
  templateUrl: './rsi-challenges-page.component.html',
  styleUrls: ['./rsi-challenges-page.component.scss'],
})
export class RsiChallengesPageComponent implements OnInit {
  public selectedDim = 4;
  public selectedMode: WhirMode = 'ZeroKnowledge';
  public coords: number[] = [];
  public taskScoresQ: number[] = [8650, 9170, 9690, 10010];
  public discoveredPeaks: { coords: number[]; score: number; minGap: number }[] = [];
  public evalResult!: RsiEvaluationResult;
  public heatmapRows: HeatmapCell[][] = [];
  public encoded!: EncodedSlot05Frames;

  // Live Consensus Sandbox State
  public chainHeight = 140;
  public sponsorBal = 60_000;
  public workerABal = 5_000;
  public workerBBal = 5_000;
  public consumedNullifiers: Set<string> = new Set<string>();
  public challenges: SandboxChallenge[] = [];
  public receipts: SandboxReceipt[] = [];

  constructor(
    public slot05: Slot05RsiChallengeService,
    private toastr: ToastrService
  ) {}

  public ngOnInit(): void {
    this.resetSandbox();
    this.selectDim(4);
  }

  public get activeSurface(): RsiSurfaceSpec {
    return this.slot05.surfaces[this.selectedDim];
  }

  public get activeBenchmark(): RsiBenchmarkRow {
    return (
      this.slot05.benchmarks.find(
        (b) => b.dim === this.selectedDim && b.mode === this.selectedMode
      ) || this.slot05.benchmarks[0]
    );
  }

  public get escrowLocked(): number {
    return this.challenges.reduce(
      (sum, c) => sum + c.bountyRemaining + (c.activeClaimWorker ? c.workerBond : 0),
      0
    );
  }

  public selectDim(dim: number): void {
    this.selectedDim = dim;
    const spec = this.activeSurface;
    this.discoveredPeaks = this.slot05.discoverLocalMaxima(spec, 4);
    this.coords = this.discoveredPeaks.length
      ? [...this.discoveredPeaks[0].coords]
      : spec.axes.map((a) => a.peak1);
    this.taskScoresQ = [8650, 9170, 9690, 10010];
    this.recompute();
  }

  public selectMode(mode: WhirMode): void {
    this.selectedMode = mode;
    this.recompute();
  }

  public loadPeak(rank: number): void {
    if (this.discoveredPeaks[rank]) {
      this.coords = [...this.discoveredPeaks[rank].coords];
      this.recompute();
    }
  }

  public perturbOffPeak(): void {
    if (this.discoveredPeaks[0]) {
      const next = [...this.discoveredPeaks[0].coords];
      next[0] = Math.min(this.activeSurface.gridSize - 2, next[0] + 1);
      this.coords = next;
      this.recompute();
    }
  }

  public setCoord(axisIdx: number, val: number): void {
    const maxI = this.activeSurface.gridSize - 2;
    const clamped = Math.min(maxI, Math.max(1, Math.floor(Number(val) || 1)));
    this.coords = this.coords.map((c, i) => (i === axisIdx ? clamped : c));
    this.recompute();
  }

  public setTaskScore(nodeIdx: number, val: number): void {
    const clamped = Math.max(0, Math.min(20000, Math.floor(Number(val) || 0)));
    this.taskScoresQ = this.taskScoresQ.map((s, i) => (i === nodeIdx ? clamped : s));
    this.recompute();
  }

  public recompute(): void {
    const spec = this.activeSurface;
    const bench = this.activeBenchmark;
    const cid = bench.r1csHash;
    this.evalResult = this.slot05.evaluateResearchJob(spec, this.coords, this.taskScoresQ, cid);
    this.buildHeatmap(spec);
    this.encoded = this.slot05.encodeSlot05Frames({
      challengeSeqId: 1,
      bountyPropId: 1,
      bountyAmount: 20_000,
      bondPropId: 1,
      workerBondAmount: 500,
      expiryHeight: this.chainHeight + 30,
      maxClaims: 3,
      dim: spec.dim,
      policyHashHex: bench.policyHash,
      dagSpecHashHex: this.evalResult.dagSpecHashHex,
      taskGraphRootHex: this.evalResult.taskGraphRootHex,
      jobNullifierHex: this.evalResult.jobNullifierHex,
      workerAddress: 'bcrt1qworkera0000000000000000000000000',
    });
  }

  private buildHeatmap(spec: RsiSurfaceSpec): void {
    const cx0 = this.coords[0];
    const cx1 = this.coords[1];
    const centerScore = this.evalResult.peakScore;
    const scores: number[] = [];
    const raw: { x0: number; x1: number; score: number; isCenter: boolean }[][] = [];
    for (let dy = -2; dy <= 2; dy++) {
      const row: { x0: number; x1: number; score: number; isCenter: boolean }[] = [];
      for (let dx = -2; dx <= 2; dx++) {
        const x0 = Math.max(0, Math.min(spec.gridSize - 1, cx0 + dx));
        const x1 = Math.max(0, Math.min(spec.gridSize - 1, cx1 + dy));
        const pt = [...this.coords];
        pt[0] = x0;
        pt[1] = x1;
        const score = this.slot05.evaluateSurface(spec, pt);
        scores.push(score);
        row.push({ x0, x1, score, isCenter: dx === 0 && dy === 0 });
      }
      raw.push(row);
    }
    const minS = Math.min(...scores);
    const maxS = Math.max(...scores);
    const span = Math.max(1, maxS - minS);
    this.heatmapRows = raw.map((r) =>
      r.map((c) => ({
        ...c,
        isHigher: !c.isCenter && c.score >= centerScore,
        intensity: Math.round(((c.score - minS) / span) * 100),
      }))
    );
  }

  // ---- Interactive Bonded Research Challenge Consensus Sandbox ----

  public resetSandbox(): void {
    this.chainHeight = 140;
    this.sponsorBal = 60_000;
    this.workerABal = 5_000;
    this.workerBBal = 5_000;
    this.consumedNullifiers = new Set<string>();
    const b4 = this.slot05.benchmarks.find((b) => b.dim === 4 && b.mode === 'ZeroKnowledge')!;
    const b5 = this.slot05.benchmarks.find((b) => b.dim === 5 && b.mode === 'ZeroKnowledge')!;
    this.challenges = [
      {
        seqId: 1,
        slug: b4.slug,
        dim: 4,
        neighbors: 80,
        whirMode: 'ZeroKnowledge',
        bountyTotal: 20_000,
        bountyRemaining: 20_000,
        workerBond: 500,
        maxClaims: 3,
        completedJobs: 0,
        expiryHeight: 170,
        status: 'open',
        activeClaimWorker: null,
        claimExpiryHeight: null,
        bestPeakScore: 0,
        slashedBonds: 0,
        policyHash: b4.policyHash,
        challengeId: b4.r1csHash,
      },
      {
        seqId: 2,
        slug: b5.slug,
        dim: 5,
        neighbors: 242,
        whirMode: 'ZeroKnowledge',
        bountyTotal: 20_000,
        bountyRemaining: 20_000,
        workerBond: 500,
        maxClaims: 4,
        completedJobs: 0,
        expiryHeight: 165,
        status: 'open',
        activeClaimWorker: null,
        claimExpiryHeight: null,
        bestPeakScore: 0,
        slashedBonds: 0,
        policyHash: b5.policyHash,
        challengeId: b5.r1csHash,
      },
    ];
    this.receipts = [
      {
        height: 140,
        frame: 'RSI_CHALLENGE_CREATE (0x30 · 71 B)',
        ok: true,
        reason: 'zk:slot05:created:challenge#1+challenge#2',
        detail: 'Sponsor locked 40,000 RSITOK across 4D Moore-80 & 5D Moore-242 --zk research pools.',
      },
    ];
  }

  public advanceBlocks(delta: number): void {
    this.chainHeight += delta;
    this.logReceipt('CHAIN_TIP', true, `height:#${this.chainHeight}`, `Advanced local tip by +${delta} blocks.`);
  }

  public stakeClaim(ch: SandboxChallenge, worker: 'A' | 'B'): void {
    if (ch.status !== 'open' || this.chainHeight > ch.expiryHeight) {
      this.logReceipt('RSI_JOB_CLAIM (0x31 · 39 B)', false, 'zk:invalid:ZkRsiChallengeExpired', `Challenge #${ch.seqId} is not open for claims.`);
      return;
    }
    if (ch.activeClaimWorker) {
      this.logReceipt('RSI_JOB_CLAIM (0x31 · 39 B)', false, 'zk:invalid:DuplicateZkRsiClaim', `Challenge #${ch.seqId} already has active bonded claim by Worker ${ch.activeClaimWorker}.`);
      return;
    }
    if (worker === 'A') this.workerABal -= ch.workerBond;
    else this.workerBBal -= ch.workerBond;
    ch.activeClaimWorker = worker;
    ch.claimExpiryHeight = Math.min(ch.expiryHeight, this.chainHeight + 12);
    this.logReceipt(
      'RSI_JOB_CLAIM (0x31 · 39 B)',
      true,
      `zk:slot05:claimed:challenge#${ch.seqId}`,
      `Worker ${worker} staked ${ch.workerBond} RSITOK bond into ~zkr: locking claim until #${ch.claimExpiryHeight}.`
    );
  }

  public tryPrematureClose(ch: SandboxChallenge): void {
    if (ch.activeClaimWorker && this.chainHeight <= (ch.claimExpiryHeight || 0)) {
      this.logReceipt(
        'RSI_CHALLENGE_CLOSE (0x33 · 7 B)',
        false,
        'zk:invalid:ZkRsiChallengeActiveClaims',
        `Sponsor blocked from rug-pulling Challenge #${ch.seqId} while Worker ${ch.activeClaimWorker}'s bonded claim is active.`
      );
      return;
    }
    if (this.chainHeight <= ch.expiryHeight && ch.completedJobs > 0) {
      this.logReceipt(
        'RSI_CHALLENGE_CLOSE (0x33 · 7 B)',
        false,
        'zk:invalid:InvalidZkRsiChallengeState',
        `Cannot close active challenge with completed jobs prior to expiry #${ch.expiryHeight}.`
      );
      return;
    }
    this.closeChallenge(ch);
  }

  public settleChallengeJob(ch: SandboxChallenge, worker: 'A' | 'B', peakRank: number): void {
    const spec = this.slot05.surfaces[ch.dim];
    const peaks = this.slot05.discoverLocalMaxima(spec, 3);
    const chosen = peaks[peakRank] || peaks[0];
    const nullifier = this.slot05.computeJobNullifierHex(ch.challengeId, chosen.coords);
    if (this.consumedNullifiers.has(nullifier)) {
      this.logReceipt(
        'RSI_JOB_SETTLE (0x32 · 71 B)',
        false,
        'zk:slot05:rejected:nullifier_already_consumed',
        `Duplicate Peak #${peakRank} ([${chosen.coords.join(',')}]) rejected — 0 RSITOK paid, 0 state drift.`
      );
      return;
    }
    if (ch.status !== 'open' || this.chainHeight > ch.expiryHeight) {
      this.logReceipt('RSI_JOB_SETTLE (0x32 · 71 B)', false, 'zk:slot05:rejected:challenge_expired', `Challenge #${ch.seqId} expired or closed.`);
      return;
    }
    const lift = Math.max(0, chosen.score - spec.minPeakScore);
    const payout = Math.min(spec.payoutMax, spec.payoutBase + Math.floor(lift / spec.payoutBonusDiv));
    if (payout > ch.bountyRemaining) {
      this.logReceipt('RSI_JOB_SETTLE (0x32 · 71 B)', false, 'zk:slot05:rejected:insufficient_bounty', `Remaining bounty ${ch.bountyRemaining} < payout ${payout}.`);
      return;
    }

    let returnedBond = 0;
    if (ch.activeClaimWorker === worker) {
      returnedBond = ch.workerBond;
      ch.activeClaimWorker = null;
      ch.claimExpiryHeight = null;
    }
    ch.bountyRemaining -= payout;
    ch.completedJobs += 1;
    ch.bestPeakScore = Math.max(ch.bestPeakScore, chosen.score);
    if (ch.completedJobs >= ch.maxClaims || ch.bountyRemaining === 0) {
      ch.status = 'completed';
    }
    if (worker === 'A') this.workerABal += payout + returnedBond;
    else this.workerBBal += payout + returnedBond;
    this.consumedNullifiers.add(nullifier);

    this.logReceipt(
      'RSI_JOB_SETTLE (0x32 · 71 B)',
      true,
      `zk:slot05:settled:worker_${worker};${payout};dim=${ch.dim};nb=${ch.neighbors}`,
      `Verified TLRC 128-bit proof (4-node DAG + ${ch.dim}D Peak #${peakRank} beating ${ch.neighbors} neighbors + Pareto) -> paid ${payout.toLocaleString()} RSITOK${returnedBond ? ` + returned ${returnedBond} bond` : ''}.`
    );
  }

  public testHijackAttack(ch: SandboxChallenge): void {
    this.logReceipt(
      'RSI_JOB_SETTLE (0x32 · 71 B)',
      false,
      'zk:slot05:rejected:verifier_rejected',
      `Attacker swapped worker_address in sidecar manifest for Challenge #${ch.seqId} -> WHIR Fiat-Shamir transcript rejected (0 balance drift).`
    );
  }

  public closeChallenge(ch: SandboxChallenge): void {
    if (ch.status === 'closed') return;
    if (ch.activeClaimWorker && this.chainHeight <= (ch.claimExpiryHeight || 0)) {
      this.tryPrematureClose(ch);
      return;
    }
    let slashed = 0;
    if (ch.activeClaimWorker && this.chainHeight > (ch.claimExpiryHeight || 0)) {
      slashed = ch.workerBond;
      ch.slashedBonds += slashed;
      ch.activeClaimWorker = null;
      ch.claimExpiryHeight = null;
    }
    const refunded = ch.bountyRemaining;
    ch.bountyRemaining = 0;
    ch.status = 'closed';
    this.sponsorBal += refunded + slashed;
    this.logReceipt(
      'RSI_CHALLENGE_CLOSE (0x33 · 7 B)',
      true,
      `zk:slot05:closed:challenge#${ch.seqId}`,
      `Refunded ${refunded.toLocaleString()} RSITOK unspent bounty${slashed ? ` + slashed ${slashed} abandoned worker bond` : ''} to Sponsor.`
    );
  }

  public copyText(label: string, text: string): void {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(
        () => this.toastr.success(`Copied ${label}`),
        () => this.toastr.info(`Selected ${label}`)
      );
    }
  }

  private logReceipt(frame: string, ok: boolean, reason: string, detail: string): void {
    this.receipts = [{ height: this.chainHeight, frame, ok, reason, detail }, ...this.receipts.slice(0, 11)];
  }
}
