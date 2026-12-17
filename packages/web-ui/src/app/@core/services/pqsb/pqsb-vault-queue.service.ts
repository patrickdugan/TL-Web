import { Injectable } from '@angular/core';
import {
  BitcoinNetwork,
  InMemoryKeyValueStore,
  PersistentKeyValueStore,
  PqsbSolverBridgeAdapter,
  PqsbVaultQueue,
  PreDerivedPqsbVault,
} from './pqsb-core';

class BrowserLocalStorageAdapter implements PersistentKeyValueStore {
  getItem(key: string): string | null {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  }
  setItem(key: string, value: string): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
  }
}

@Injectable({ providedIn: 'root' })
export class PqsbVaultQueueService {
  private queue?: PqsbVaultQueue;

  public configure(opts: {
    adapter: PqsbSolverBridgeAdapter;
    network: BitcoinNetwork;
    level?: 124 | 132;
    store?: PersistentKeyValueStore;
  }): PqsbVaultQueue {
    const store =
      opts.store ??
      (typeof localStorage !== 'undefined' ? new BrowserLocalStorageAdapter() : new InMemoryKeyValueStore());
    this.queue = new PqsbVaultQueue({
      adapter: opts.adapter,
      store,
      network: opts.network,
      level: opts.level ?? 124,
    });
    return this.queue;
  }

  public get instance(): PqsbVaultQueue {
    if (!this.queue) {
      throw new Error('PqsbVaultQueueService is not configured; call configure() with an Espresso bridge adapter');
    }
    return this.queue;
  }

  public ensurePreDerived(minReady = 2): Promise<PreDerivedPqsbVault[]> {
    return this.instance.ensurePreDerived(minReady);
  }

  public allocateNextVault(excludeVaultIds: string[] = []): Promise<PreDerivedPqsbVault> {
    return this.instance.allocateNextVault(excludeVaultIds);
  }
}
