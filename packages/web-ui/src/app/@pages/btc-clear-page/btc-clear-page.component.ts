import { Component, OnInit } from '@angular/core';
import { ToastrService } from 'ngx-toastr';
import {
  EncodedSlot04Frames,
  Slot04BtcPayService,
  Slot04OrderForm,
  Slot04OrderStatus,
  WhirMode,
} from 'src/app/@core/services/slot04-btc-pay.service';

export interface SimOrder {
  seqId: number;
  saleAmount: number;
  bondAmount: number;
  requiredSats: number;
  createdHeight: number;
  acceptedHeight: number | null;
  expiryHeight: number;
  coopGraceBlocks: number;
  bondSlashBps: number;
  whirMode: WhirMode;
  status: Slot04OrderStatus;
  paymentNullifier: string | null;
  bondSlashed: number;
  bondReturned: number;
}

export interface ReceiptLogRow {
  height: number;
  disposition: 'applied' | 'rejected';
  frame: string;
  reason: string;
  detail: string;
}

@Component({
  selector: 'tl-btc-clear-page',
  templateUrl: './btc-clear-page.component.html',
  styleUrls: ['./btc-clear-page.component.scss'],
})
export class BtcClearPageComponent implements OnInit {
  public readonly scriptPresets = [
    { label: 'P2WPKH (22 B · bcrt1q…)', hex: '00147d88cee700ed3bb204b73f0614fe2521d91b9098' },
    { label: 'P2TR Taproot (34 B · bcrt1p…)', hex: '5120a60869f0dbcf1dc659c9cecbaf8050135ea9e8cdc487053f1dc6880949dc684c' },
    { label: 'P2WSH (34 B · bcrt1q…)', hex: '002095a0ed3b03433de7349a5c711c52502218a9e663222a99923a98945169c25596' },
  ];

  public form: Slot04OrderForm = {
    orderSeqId: 3,
    salePropertyId: 1,
    saleTicker: 'TLUSD',
    saleAmount: 10000,
    bondPropertyId: 1,
    bondTicker: 'TLUSD',
    bondAmount: 2000,
    requiredSats: 75000,
    expiryHeight: 150,
    minConfirmations: 1,
    coopGraceBlocks: 2,
    bondSlashBps: 10000,
    whirMode: 'ZeroKnowledge',
    networkId: 'REGT',
    sellerScriptPubKey: '00147d88cee700ed3bb204b73f0614fe2521d91b9098',
    paymentTxidHex: '12c1eb29ff127ddd2b360d69ff0f99bffd212ebece97e610eec7cdce4d32130e',
    paymentVout: 0,
  };

  public encoded!: EncodedSlot04Frames;

  // Interactive deterministic consensus sandbox state
  public currentHeight = 112;
  public sellerBalance = 982000;
  public buyerBalance = 0;
  public escrowBalance = 18000;
  public consumedNullifiers: string[] = [];
  public orders: SimOrder[] = [];
  public receipts: ReceiptLogRow[] = [];
  private nextSeqId = 3;

  constructor(
    public slot04: Slot04BtcPayService,
    private toastr: ToastrService
  ) {}

  ngOnInit(): void {
    this.recomputeFrames();
    this.resetSandbox();
  }

  recomputeFrames(): void {
    this.encoded = this.slot04.encodeAllFrames(this.form);
  }

  applyScriptPreset(hex: string): void {
    this.form.sellerScriptPubKey = hex;
    this.recomputeFrames();
  }

  setWhirMode(mode: WhirMode): void {
    this.form.whirMode = mode;
    this.recomputeFrames();
  }

  setNetwork(net: 'REGT' | 'TST4'): void {
    this.form.networkId = net;
    this.recomputeFrames();
  }

  resetSandbox(): void {
    this.currentHeight = 112;
    this.sellerBalance = 982000;
    this.buyerBalance = 0;
    this.escrowBalance = 18000;
    this.consumedNullifiers = [];
    this.nextSeqId = 3;
    this.orders = [
      {
        seqId: 1,
        saleAmount: 5000,
        bondAmount: 1000,
        requiredSats: 50000,
        createdHeight: 108,
        acceptedHeight: null,
        expiryHeight: 148,
        coopGraceBlocks: 2,
        bondSlashBps: 10000,
        whirMode: 'Standard',
        status: 'open',
        paymentNullifier: null,
        bondSlashed: 0,
        bondReturned: 0,
      },
      {
        seqId: 2,
        saleAmount: 10000,
        bondAmount: 2000,
        requiredSats: 75000,
        createdHeight: 109,
        acceptedHeight: 110,
        expiryHeight: 149,
        coopGraceBlocks: 2,
        bondSlashBps: 10000,
        whirMode: 'ZeroKnowledge',
        status: 'locked',
        paymentNullifier: null,
        bondSlashed: 0,
        bondReturned: 0,
      },
    ];
    this.receipts = [
      {
        height: 110,
        disposition: 'applied',
        frame: 'BTC_PAY_ACCEPT (0x2c · 7 B)',
        reason: 'zk:slot04:accepted:order#2',
        detail: 'Order #2 locked by Buyer (10,000 sale + 2,000 bond in ~zkb:). Grace elapses at height 112.',
      },
      {
        height: 109,
        disposition: 'applied',
        frame: 'BTC_PAY_CREATE (0x2b · 68 B)',
        reason: 'zk:slot04:created:order#2',
        detail: 'Seller escrowed 10,000 TLUSD + 2,000 TLUSD bond (100% slash, --zk mode).',
      },
      {
        height: 108,
        disposition: 'applied',
        frame: 'BTC_PAY_CREATE (0x2b · 68 B)',
        reason: 'zk:slot04:created:order#1',
        detail: 'Seller escrowed 5,000 TLUSD + 1,000 TLUSD bond (Open for Buyer accept).',
      },
    ];
  }

  mineBlock(count = 1): void {
    this.currentHeight += count;
    this.toastr.info(`Mined +${count} block${count > 1 ? 's' : ''} → height ${this.currentHeight}`);
  }

  createOrderFromBuilder(): void {
    const sale = Math.max(1, Math.floor(this.form.saleAmount));
    const bond = Math.max(1, Math.floor(this.form.bondAmount));
    const total = sale + bond;
    if (total > this.sellerBalance) {
      this.toastr.error(`Insufficient Seller balance (${this.sellerBalance} TLUSD) to lock ${total} TLUSD.`);
      return;
    }
    const seqId = this.nextSeqId++;
    const expiry = Math.max(this.currentHeight + 5, Math.floor(this.form.expiryHeight));
    this.sellerBalance -= total;
    this.escrowBalance += total;
    this.orders.unshift({
      seqId,
      saleAmount: sale,
      bondAmount: bond,
      requiredSats: Math.max(1, Math.floor(this.form.requiredSats)),
      createdHeight: this.currentHeight,
      acceptedHeight: null,
      expiryHeight: expiry,
      coopGraceBlocks: Math.max(0, Math.floor(this.form.coopGraceBlocks)),
      bondSlashBps: Math.max(0, Math.min(10000, Math.floor(this.form.bondSlashBps))),
      whirMode: this.form.whirMode,
      status: 'open',
      paymentNullifier: null,
      bondSlashed: 0,
      bondReturned: 0,
    });
    this.form.orderSeqId = seqId;
    this.recomputeFrames();
    this.logReceipt(
      'applied',
      'BTC_PAY_CREATE (0x2b · 68 B)',
      `zk:slot04:created:order#${seqId}`,
      `Locked ${sale.toLocaleString()} TLUSD sale + ${bond.toLocaleString()} TLUSD bond into ~zkb:.`
    );
    this.toastr.success(`Order #${seqId} created (${total.toLocaleString()} TLUSD locked in ~zkb:)`);
  }

  acceptOrder(order: SimOrder): void {
    if (order.status !== 'open') return;
    order.status = 'locked';
    order.acceptedHeight = this.currentHeight;
    this.logReceipt(
      'applied',
      'BTC_PAY_ACCEPT (0x2c · 7 B)',
      `zk:slot04:accepted:order#${order.seqId}`,
      `Order #${order.seqId} Locked at height ${this.currentHeight}. Seller cancel blocked until > ${order.expiryHeight}.`
    );
    this.toastr.success(`Order #${order.seqId} locked by Buyer`);
  }

  attemptEarlyCancel(order: SimOrder): void {
    if (order.status === 'open') {
      const refund = order.saleAmount + order.bondAmount;
      order.status = 'canceled';
      order.bondReturned = order.bondAmount;
      this.escrowBalance -= refund;
      this.sellerBalance += refund;
      this.logReceipt(
        'applied',
        'BTC_PAY_CANCEL_OR_EXPIRE (0x2f · 7 B)',
        `zk:slot04:canceled:order#${order.seqId}`,
        `Open order #${order.seqId} canceled cleanly; ${refund.toLocaleString()} TLUSD returned to Seller.`
      );
      this.toastr.info(`Open Order #${order.seqId} canceled; full escrow returned`);
      return;
    }
    if (order.status === 'locked' && this.currentHeight <= order.expiryHeight) {
      this.logReceipt(
        'rejected',
        'BTC_PAY_CANCEL_OR_EXPIRE (0x2f · 7 B)',
        'zk:invalid:ZkBtcOrderNotExpired',
        `Illegal Seller cancel on Locked Order #${order.seqId} (height ${this.currentHeight} <= expiry ${order.expiryHeight}) — 0 state drift.`
      );
      this.toastr.warning('Blocked: Seller cannot cancel a Locked order before expiry!');
      return;
    }
    if (order.status === 'locked' && this.currentHeight > order.expiryHeight) {
      const refund = order.saleAmount + order.bondAmount;
      order.status = 'expired';
      order.bondReturned = order.bondAmount;
      this.escrowBalance -= refund;
      this.sellerBalance += refund;
      this.logReceipt(
        'applied',
        'BTC_PAY_CANCEL_OR_EXPIRE (0x2f · 7 B)',
        `zk:slot04:expired:order#${order.seqId}`,
        `Expired order #${order.seqId} refunded ${refund.toLocaleString()} TLUSD to Seller.`
      );
      this.toastr.info(`Order #${order.seqId} expired; Seller reclaimed escrow + bond`);
    }
  }

  coopRelease(order: SimOrder): void {
    if (order.status !== 'locked') return;
    order.status = 'settled_cooperative';
    order.bondSlashed = 0;
    order.bondReturned = order.bondAmount;
    this.escrowBalance -= order.saleAmount + order.bondAmount;
    this.buyerBalance += order.saleAmount;
    this.sellerBalance += order.bondAmount;
    this.logReceipt(
      'applied',
      'BTC_PAY_COOP_RELEASE (0x2d · 7 B)',
      `zk:slot04:coop_released:order#${order.seqId}`,
      `Buyer paid ${order.requiredSats.toLocaleString()} sats pure L1 BTC (0 OP_RETURN). Seller released ${order.saleAmount.toLocaleString()} TLUSD & reclaimed 100% bond (${order.bondAmount.toLocaleString()} TLUSD) at 0 ms ZK cost.`
    );
    this.toastr.success(`Order #${order.seqId} co-op released (0 ms ZK · 100% bond returned)`);
  }

  zkClearOrder(order: SimOrder, reuseExistingNullifier = false): void {
    if (order.status !== 'locked') return;
    if (this.currentHeight > order.expiryHeight) {
      this.logReceipt(
        'rejected',
        'BTC_PAY_ZK_CLEAR (0x2e · 71 B)',
        'zk:slot04:rejected:order_expired',
        `Order #${order.seqId} expired at height ${order.expiryHeight} — 0 state drift.`
      );
      this.toastr.error('Rejected: order_expired (0 state drift)');
      return;
    }

    const nullifier =
      reuseExistingNullifier && this.consumedNullifiers.length > 0
        ? this.consumedNullifiers[0]
        : this.slot04.encodeAllFrames({
            ...this.form,
            orderSeqId: order.seqId,
            paymentVout: order.seqId,
          }).paymentNullifierHex;

    if (this.consumedNullifiers.includes(nullifier)) {
      this.logReceipt(
        'rejected',
        'BTC_PAY_ZK_CLEAR (0x2e · 71 B)',
        'zk:slot04:rejected:nullifier_already_consumed',
        `Double-claim blocked! Nullifier ${nullifier.slice(0, 16)}… already consumed — 0 balance & 0 main_hash drift.`
      );
      this.toastr.error('Rejected: nullifier_already_consumed (0 state drift)');
      return;
    }

    const graceAnchor = order.acceptedHeight ?? order.createdHeight;
    const sellerDefaulted = this.currentHeight >= graceAnchor + order.coopGraceBlocks;
    const { bondToBuyer, bondToSeller } = this.slot04.computeBondSplit(
      order.bondAmount,
      order.bondSlashBps,
      sellerDefaulted
    );

    order.status = 'settled_zk_proof';
    order.paymentNullifier = nullifier;
    order.bondSlashed = bondToBuyer;
    order.bondReturned = bondToSeller;
    this.consumedNullifiers.push(nullifier);

    this.escrowBalance -= order.saleAmount + order.bondAmount;
    this.buyerBalance += order.saleAmount + bondToBuyer;
    this.sellerBalance += bondToSeller;

    const prof = this.slot04.telemetry[order.whirMode];
    this.logReceipt(
      'applied',
      'BTC_PAY_ZK_CLEAR (0x2e · 71 B)',
      `zk:slot04:cleared:${order.saleAmount};${bondToBuyer};${bondToSeller}`,
      `Relayer verified ${order.whirMode} proof (${prof.proofKiB}, ${prof.verifierMs} ms). Buyer +${(order.saleAmount + bondToBuyer).toLocaleString()} TLUSD (${bondToBuyer.toLocaleString()} slashed bond), nullifier ${nullifier.slice(0, 14)}… consumed.`
    );
    this.toastr.success(
      `Order #${order.seqId} ZK-cleared! Buyer +${order.saleAmount.toLocaleString()} sale +${bondToBuyer.toLocaleString()} bond slash`
    );
  }

  isGraceElapsed(order: SimOrder): boolean {
    const anchor = order.acceptedHeight ?? order.createdHeight;
    return this.currentHeight >= anchor + order.coopGraceBlocks;
  }

  statusLabel(status: Slot04OrderStatus): string {
    switch (status) {
      case 'open': return 'OPEN';
      case 'locked': return 'LOCKED';
      case 'settled_cooperative': return 'CO-OP RELEASED';
      case 'settled_zk_proof': return 'ZK CLEARED';
      case 'canceled': return 'CANCELED';
      case 'expired': return 'EXPIRED';
    }
  }

  statusClass(status: Slot04OrderStatus): string {
    switch (status) {
      case 'open': return 'lw-badge-blue';
      case 'locked': return 'lw-badge-btc';
      case 'settled_cooperative':
      case 'settled_zk_proof': return 'lw-badge-mint';
      default: return 'lw-badge-red';
    }
  }

  async copyText(label: string, value: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(value);
      this.toastr.success(`Copied ${label}`);
    } catch {
      this.toastr.info(`Selected ${label} — copy manually from code box`);
    }
  }

  private logReceipt(
    disposition: 'applied' | 'rejected',
    frame: string,
    reason: string,
    detail: string
  ): void {
    this.receipts.unshift({ height: this.currentHeight, disposition, frame, reason, detail });
    if (this.receipts.length > 10) {
      this.receipts.pop();
    }
  }
}
