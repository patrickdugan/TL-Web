import { Component, OnDestroy, OnInit } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { ConnectionService } from 'src/app/@core/services/connections.service';
import { ToastrService } from 'ngx-toastr';
import { AlgoTradingService, StrategyRow } from 'src/app/@core/services/algo-trading.service';
import { WalletService } from 'src/app/@core/services/wallet.service';
import {
  AdversarialControlRecord,
  Slot04BtcPayService,
  VerifiedTelemetryProfile,
  WhirMode,
} from 'src/app/@core/services/slot04-btc-pay.service';

interface LaunchAlgoButton {
  icon: string;
  title: string;
  subtitle: string;
  strategyName: string;
  strategyId?: string;
  amount: number;
}

interface FlowStep {
  step: string;
  title: string;
  actor: string;
  wireTag: string;
  wireBadgeClass: string;
  summary: string;
  sellerBal: string;
  buyerBal: string;
  escrowBal: string;
  nullifiers: string;
}

@Component({
  selector: 'tl-home-page',
  templateUrl: './home-page.component.html',
  styleUrls: ['./home-page.component.scss'],
})
export class HomePageComponent implements OnInit, OnDestroy {
  constructor(
    private connectionService: ConnectionService,
    private toastrService: ToastrService,
    private algoTradingService: AlgoTradingService,
    private walletService: WalletService,
    private router: Router,
    public slot04: Slot04BtcPayService
  ) {}

  public walletAddress: string | null = null;
  public balanceVisible = false;
  public selectedMode: WhirMode = 'Standard';
  public selectedFlow: 'coop' | 'zk' = 'zk';
  public activeStepIdx = 3;

  public readonly coopSteps: FlowStep[] = [
    {
      step: '01',
      title: 'Lock Sale + Bond',
      actor: 'Seller',
      wireTag: '0x2b · 68 B',
      wireBadgeClass: 'lw-badge-blue',
      summary: 'Seller locks 5,000 TLUSD sale + 1,000 TLUSD Seller Bond into ~zkb:<order_id> pinning scriptPubKey & 50,000 sats.',
      sellerBal: '994,000 TLUSD',
      buyerBal: '0 TLUSD',
      escrowBal: '6,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '02',
      title: 'Buyer Locks Order',
      actor: 'Buyer',
      wireTag: '0x2c · 7 B',
      wireBadgeClass: 'lw-badge-mint',
      summary: 'Order transitions Open → Locked. Any illegal Seller early cancel before expiry is consensus-rejected (ZkBtcOrderNotExpired).',
      sellerBal: '994,000 TLUSD',
      buyerBal: '0 TLUSD',
      escrowBal: '6,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '03',
      title: 'Pure L1 BTC Payment',
      actor: 'Any BTC Wallet',
      wireTag: '0 OP_RETURN',
      wireBadgeClass: 'lw-badge-btc',
      summary: 'Buyer sends 50,000 sats native P2WPKH BTC directly to Seller. Zero TradeLayer metadata on the Bitcoin payment tx.',
      sellerBal: '994,000 TLUSD + 50k sats',
      buyerBal: '0 TLUSD',
      escrowBal: '6,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '04',
      title: 'Co-op Release',
      actor: 'Seller',
      wireTag: '0x2d · 7 B',
      wireBadgeClass: 'lw-badge-mint',
      summary: 'Seller confirms BTC receipt and releases 5,000 TLUSD → Buyer, reclaiming 100% of 1,000 TLUSD bond with 0 ms ZK cost.',
      sellerBal: '995,000 TLUSD + 50k sats',
      buyerBal: '5,000 TLUSD',
      escrowBal: '0 TLUSD',
      nullifiers: '0 consumed',
    },
  ];

  public readonly zkSteps: FlowStep[] = [
    {
      step: '01',
      title: 'Lock Sale + Bond',
      actor: 'Seller',
      wireTag: '0x2b · 68 B',
      wireBadgeClass: 'lw-badge-blue',
      summary: 'Seller locks 10,000 TLUSD sale + 2,000 TLUSD slashable Seller Bond (100% slash after 2-block grace) for 75,000 sats.',
      sellerBal: '983,000 TLUSD',
      buyerBal: '5,000 TLUSD',
      escrowBal: '12,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '02',
      title: 'Lock & Pay Pure BTC',
      actor: 'Buyer + BTC Wallet',
      wireTag: '0 OP_RETURN',
      wireBadgeClass: 'lw-badge-btc',
      summary: 'Buyer locks via 7 B BTC_PAY_ACCEPT, then pays 75,000 sats pure L1 BTC (113 B non-witness SegWit tx, 0 OP_RETURN outputs).',
      sellerBal: '983,000 TLUSD + 75k sats',
      buyerBal: '5,000 TLUSD',
      escrowBal: '12,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '03',
      title: 'Seller Stalls Past Grace',
      actor: 'Chain Height',
      wireTag: 'GRACE ELAPSED',
      wireBadgeClass: 'lw-badge-red',
      summary: 'Seller ignores the confirmed BTC payment past coop_grace_blocks. Seller cannot cancel; Buyer funds remain protected in ~zkb:.',
      sellerBal: '983,000 TLUSD + 75k sats',
      buyerBal: '5,000 TLUSD',
      escrowBal: '12,000 TLUSD',
      nullifiers: '0 consumed',
    },
    {
      step: '04',
      title: 'ZK Clear + Bond Slash',
      actor: 'Any Relayer',
      wireTag: '0x2e · 71 B',
      wireBadgeClass: 'lw-badge-mint',
      summary: 'Unprivileged relayer submits 71 B BTC_PAY_ZK_CLEAR + 128-bit WHIR proof. Buyer receives 10k sale + 2k SLASHED BOND; nullifier consumed.',
      sellerBal: '983,000 TLUSD (Bond Lost)',
      buyerBal: '17,000 TLUSD (+2k Bond)',
      escrowBal: '0 TLUSD',
      nullifiers: '1 consumed',
    },
  ];

  public readonly launchButtons: LaunchAlgoButton[] = [
    { icon: 'SA', title: 'Swing Atlas', subtitle: '2-3 trades per week', strategyName: 'Swing Atlas', amount: 0.025 },
    { icon: 'PS', title: 'Pulse Scalp', subtitle: '2-3 trades per day', strategyName: 'Pulse Scalp', amount: 0.025 },
    { icon: 'RI', title: 'Ribbon Intraday', subtitle: '10-20 trades per day', strategyName: 'Ribbon Intraday', amount: 0.025 },
    { icon: 'OS', title: 'Orderflow Sprint', subtitle: 'High frequency mode', strategyName: 'Orderflow Sprint', amount: 0.025 },
  ];

  public icoTargetUsd = 2500000;
  public icoBaseRaisedUsd = 1842500;
  public algoProfitUsd = 0;
  public icoContributionUsd = 0;
  public runningAlgoCount = 0;
  public allocateProfitToIco = false;

  private readonly icoSettingKey = 'tl.allocateProfitToIco';
  private readonly subs: Subscription[] = [];

  get activeTelemetry(): VerifiedTelemetryProfile {
    return this.slot04.telemetry[this.selectedMode];
  }

  get currentSteps(): FlowStep[] {
    return this.selectedFlow === 'coop' ? this.coopSteps : this.zkSteps;
  }

  get activeStep(): FlowStep {
    const list = this.currentSteps;
    return list[Math.min(this.activeStepIdx, list.length - 1)];
  }

  get adversarialControls(): AdversarialControlRecord[] {
    return this.slot04.adversarialControls;
  }

  get icoRaisedUsd(): number {
    return this.icoBaseRaisedUsd + this.icoContributionUsd;
  }

  get icoProgressPercent(): number {
    if (!this.icoTargetUsd) return 0;
    return Math.min(100, (this.icoRaisedUsd / this.icoTargetUsd) * 100);
  }

  async ngOnInit(): Promise<void> {
    this.allocateProfitToIco = localStorage.getItem(this.icoSettingKey) === 'true';
    await this.algoTradingService.init();
    this.algoTradingService.fetchDiscovery();
    this.algoTradingService.fetchRunning();
    this.subs.push(
      this.walletService.address$.subscribe((address) => {
        this.walletAddress = address;
        this.balanceVisible = !!address;
      }),
      this.algoTradingService.discovery$.subscribe((discovery) => this.bindStrategiesToButtons(discovery)),
      this.algoTradingService.running$.subscribe((running) => {
        this.runningAlgoCount = running.length;
        const positiveProfit = running
          .map((row) => Number(row.pnlUsd) || 0)
          .filter((pnl) => pnl > 0)
          .reduce((acc, pnl) => acc + pnl, 0);
        this.algoProfitUsd = positiveProfit;
        this.recomputeIcoContribution();
      })
    );
  }

  ngOnDestroy(): void {
    for (const sub of this.subs) {
      sub.unsubscribe();
    }
  }

  selectMode(mode: WhirMode): void {
    this.selectedMode = mode;
  }

  selectFlow(flow: 'coop' | 'zk'): void {
    this.selectedFlow = flow;
    this.activeStepIdx = flow === 'coop' ? 3 : 3;
  }

  selectStep(index: number): void {
    this.activeStepIdx = index;
  }

  openClearingDesk(): void {
    this.router.navigateByUrl('/btc-clear');
  }

  openRsiChallenges(): void {
    this.router.navigateByUrl('/rsi-challenges');
  }

  focusBondSlashDemo(): void {
    this.selectedFlow = 'zk';
    this.activeStepIdx = 3;
    const el = document.getElementById('slot04-flow-section');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  async connectWallet(): Promise<void> {
    try {
      if (!this.walletService.getPhantomProvider() && !this.walletService.hasTradeLayerWallet()) {
        this.toastrService.error('No wallet detected. Please install a browser wallet extension.');
        return;
      }
      await this.walletService.connectPreferred();
      const accounts = await this.walletService.requestAccounts(this.walletService.network);
      const nextAddress = this.walletService.getPrimaryAddress(accounts);
      this.walletAddress = nextAddress;
      this.balanceVisible = !!nextAddress;
      this.toastrService.success('Wallet connected successfully!');
    } catch (error) {
      console.error('Wallet connection error:', error);
      this.toastrService.error('Failed to connect wallet.');
    }
  }

  onToggleIcoAllocation(enabled: boolean): void {
    this.allocateProfitToIco = enabled;
    localStorage.setItem(this.icoSettingKey, String(enabled));
    this.recomputeIcoContribution();
  }

  private recomputeIcoContribution(): void {
    this.icoContributionUsd = this.allocateProfitToIco ? this.algoProfitUsd * 0.1 : 0;
  }

  launchAlgo(button: LaunchAlgoButton): void {
    if (!button.strategyId) {
      this.toastrService.warning('Algo profile not loaded yet. Open the Algo page once to initialize if needed.');
      return;
    }
    this.algoTradingService.runSystem(button.strategyId, { amount: button.amount });
    this.toastrService.success(`${button.title} started`);
  }

  private bindStrategiesToButtons(discovery: StrategyRow[]): void {
    for (const button of this.launchButtons) {
      const match = discovery.find((row) => row.name === button.strategyName);
      button.strategyId = match?.id;
    }
  }

  get abbreviatedAddress(): string {
    if (!this.walletAddress) return '';
    return `${this.walletAddress.slice(0, 6)}...${this.walletAddress.slice(-4)}`;
  }
}
