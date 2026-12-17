import { Injectable } from '@angular/core';
import {
  BitcoinNetwork,
  DirectMinerRelayClient,
  DirectRelayTransport,
  InMemoryKeyValueStore,
  PersistentKeyValueStore,
  RelaySubmissionReceipt,
} from './pqsb-core';

class BrowserRelayStorage implements PersistentKeyValueStore {
  getItem(key: string): string | null {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  }
  setItem(key: string, value: string): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  }
}

/**
 * Angular service wrapping `DirectMinerRelayClient`.
 * Enforces direct-to-miner submission (e.g. MARA Slipstream / private pool RPC) for bare
 * PQSB-Legacy transactions and provides the `privateRelayRollovers` toggle for C_i -> C_{i+1}.
 */
@Injectable({ providedIn: 'root' })
export class DirectMinerRelayService {
  private client?: DirectMinerRelayClient;

  public configure(opts: {
    transport: DirectRelayTransport;
    network: BitcoinNetwork;
    privateRelayRollovers?: boolean;
    store?: PersistentKeyValueStore;
  }): DirectMinerRelayClient {
    const store =
      opts.store ??
      (typeof localStorage !== 'undefined' ? new BrowserRelayStorage() : new InMemoryKeyValueStore());
    this.client = new DirectMinerRelayClient({
      transport: opts.transport,
      store,
      network: opts.network,
      privateRelayRollovers: opts.privateRelayRollovers ?? true,
    });
    return this.client;
  }

  public get instance(): DirectMinerRelayClient {
    if (!this.client) {
      throw new Error('DirectMinerRelayService is not configured');
    }
    return this.client;
  }

  public setPrivateRelayRollovers(enabled: boolean): void {
    this.instance.privateRelayRollovers = enabled;
  }

  public getPrivateRelayRollovers(): boolean {
    return this.instance.privateRelayRollovers;
  }

  public submitPqsbCustodyTx(params: {
    vaultId: string;
    outpoint: string;
    txid: string;
    rawHex: string;
    rawTxDigest: string;
    cpfpChildRawHex?: string;
  }): Promise<RelaySubmissionReceipt> {
    return this.instance.submitPqsbCustodyTx({ ...params, usePublicMempool: false });
  }

  public submitChannelRolloverTx(params: {
    txid: string;
    rawHex: string;
    forcePrivateRelay?: boolean;
  }): Promise<RelaySubmissionReceipt> {
    return this.instance.submitChannelRolloverTx(params);
  }
}
