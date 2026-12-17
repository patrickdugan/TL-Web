import { Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';
import {
  AutoCyclerPhase,
  ChannelAutoCycler,
  ChannelSnapshot,
  ColdExitRecord,
  EphemeralKeyPair,
  PreDerivedPqsbVault,
  RolloverPeerAdapter,
  SignedOffChainTrade,
} from './pqsb-core';
import { DirectMinerRelayService } from './direct-miner-relay.service';
import { PqsbVaultQueueService } from './pqsb-vault-queue.service';

export interface AutoCyclerStatusView {
  phase: AutoCyclerPhase;
  channelAddress: string;
  rolloverSeq: number;
  withdrawAuthorityA: string;
  withdrawAuthorityB: string;
  retiredCount: number;
  coldExit?: ColdExitRecord;
}

@Injectable({ providedIn: 'root' })
export class ChannelAutoCyclerService {
  private cycler?: ChannelAutoCycler;
  private ttlTimer?: ReturnType<typeof setInterval>;
  private readonly statusSubject = new BehaviorSubject<AutoCyclerStatusView | null>(null);
  public readonly status$ = this.statusSubject.asObservable();

  constructor(
    private readonly vaultQueueService: PqsbVaultQueueService,
    private readonly relayService: DirectMinerRelayService
  ) {}

  public startChannel(opts: {
    initialChannel: ChannelSnapshot;
    initialLocalKey: EphemeralKeyPair;
    authorityVaultV2: PreDerivedPqsbVault;
    authorityOutpoint: string;
    authoritySats: number;
    peer: RolloverPeerAdapter;
    channelTtlMs?: number;
    rolloverOnEveryFill?: boolean;
  }): ChannelAutoCycler {
    this.stop();
    this.cycler = new ChannelAutoCycler({
      ...opts,
      vaultQueue: this.vaultQueueService.instance,
      relay: this.relayService.instance,
    });
    this.emitStatus();
    if (opts.channelTtlMs && opts.channelTtlMs > 0) {
      this.ttlTimer = setInterval(() => {
        this.cycler?.tickTtl().then(() => this.emitStatus()).catch(() => {});
      }, Math.min(opts.channelTtlMs, 10_000));
    }
    return this.cycler;
  }

  public stop(): void {
    if (this.ttlTimer) {
      clearInterval(this.ttlTimer);
      this.ttlTimer = undefined;
    }
  }

  public async onTradeFilled(trade: SignedOffChainTrade): Promise<{ rolledOver: boolean; txid?: string }> {
    if (!this.cycler) throw new Error('ChannelAutoCyclerService has no active channel');
    const res = await this.cycler.onTradeFilled(trade);
    this.emitStatus();
    return res;
  }

  public async triggerUncooperativeColdExit(params: {
    propertyId: number;
    currentBlockHeight: number;
    destinationSats: number;
    cpfpChildRawHex?: string;
  }): Promise<ColdExitRecord> {
    if (!this.cycler) throw new Error('ChannelAutoCyclerService has no active channel');
    const rec = await this.cycler.executeColdExit({
      ...params,
      trigger: 'uncooperative_peer_fallback',
    });
    this.emitStatus();
    return rec;
  }

  public onBlockHeight(height: number): boolean {
    if (!this.cycler) return false;
    const settled = this.cycler.onBlockHeight(height);
    this.emitStatus();
    return settled;
  }

  private emitStatus(): void {
    if (!this.cycler) {
      this.statusSubject.next(null);
      return;
    }
    this.statusSubject.next({
      phase: this.cycler.phase,
      channelAddress: this.cycler.current.channelAddress,
      rolloverSeq: this.cycler.current.rolloverSeq,
      withdrawAuthorityA: this.cycler.current.withdrawAuthorityA,
      withdrawAuthorityB: this.cycler.current.withdrawAuthorityB,
      retiredCount: this.cycler.retiredChannels.size,
      coldExit: this.cycler.coldExit,
    });
  }
}
