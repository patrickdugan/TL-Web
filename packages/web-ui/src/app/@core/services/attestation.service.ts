import { Injectable } from "@angular/core";
import { ToastrService } from "ngx-toastr";
import { AuthService } from "./auth.service";
import { RpcService } from "./rpc.service";
import { ApiService } from "./api.service";
import {WalletService} from "./wallet.service"
import {BalanceService} from "./balance.service"
import { RelayerWsService } from "./relayer-ws.service";
import { environment } from "src/environments/environment";

export function findActiveAttestationForAddress(response: any, address: string): any | null {
    const payload = response?.data ?? response;
    const entries = Array.isArray(payload)
        ? payload
        : Array.isArray(payload?.data)
            ? payload.data
            : [];

    return entries.find((entry: any) => {
        const data = entry?.data && typeof entry.data === 'object' ? entry.data : entry;
        return (data?.address ?? entry?.address) === address
            && (data?.status ?? entry?.status) === 'active';
    }) || null;
}

@Injectable({
    providedIn: 'root',
})

export class AttestationService {
    private attestations: { 
      address: string; 
      isAttested: boolean | 'PENDING'; 
      data?: { status: string; [key: string]: any } | null; // Optional data field
    }[] = [];

    private looping: boolean = false;
    private initialized = false;
    private updateInterval: ReturnType<typeof setInterval> | null = null;
    private refreshPromise: Promise<void> | null = null;
    private addressChecks = new Map<string, Promise<boolean>>();

    constructor(
        private authService: AuthService,
        private rpcService: RpcService,
        private apiService: ApiService,
        private walletService: WalletService,
        private toastrService: ToastrService,
        private balanceService: BalanceService,
        private relayerWsService: RelayerWsService
    ) { }

    get tlApi() {
        return this.apiService.newTlApi;
    }

    onInit() {
        if (this.initialized) return;
        this.initialized = true;
        this.authService.updateAddressesSubs$
            .subscribe(kp => {
                if (!kp.length) this.removeAll();
                this.checkAllAtt();
            });

        this.rpcService.blockSubs$
            .subscribe(() => this.checkPending());
        console.log('initializing attestation loop')    
        this.startAttestationUpdateInterval();
    }

    startAttestationUpdateInterval() {
        if (this.updateInterval) return;
        this.looping = true;
        void this.checkAllAtt();
        this.updateInterval = setInterval(() => void this.checkAllAtt(), 20000);
    }

    private async checkAllAtt() {
        if (this.refreshPromise) return this.refreshPromise;

        const refresh = this.refreshAllAttestations();
        this.refreshPromise = refresh;
        try {
            await refresh;
        } finally {
            if (this.refreshPromise === refresh) this.refreshPromise = null;
        }
    }

    private async refreshAllAttestations() {
        try {
            const accounts = await this.walletService.requestAccounts(this.balanceService.NETWORK);
            const addresses = accounts.map((account) => account.address);
            console.log('Addresses fetched from wallet: ', addresses);

            for (const address of addresses) {
                await this.checkAttAddress(address);
            }
        } catch (error: any) {
            console.error('Error checking attestations:', error.message);
        }
    }

    async checkAttAddress(address: string): Promise<boolean> {
        const existing = this.addressChecks.get(address);
        if (existing) return existing;

        const check = this.checkAttAddressInternal(address);
        this.addressChecks.set(address, check);
        try {
            return await check;
        } finally {
            if (this.addressChecks.get(address) === check) this.addressChecks.delete(address);
        }
    }

    private async checkAttAddressInternal(address: string): Promise<boolean> {
        console.log('Checking attestation for address: ' + address);

        const network = this.rpcService.NETWORK || 'LTC';
        const url = environment.ENDPOINTS[network]?.relayerUrl || environment.ENDPOINTS.LTC.relayerUrl;

        try {
            const payload = { address, id: 0 };
            this.relayerWsService.setBaseUrl(url);
            const response = await this.relayerWsService.request<any>(
              `/rpc/tl_getAttestations`,
              {
                method: "POST",
                body: payload,
              }
            );

            const attestationData = findActiveAttestationForAddress(response, address);
            const activeAttestation = attestationData?.data && typeof attestationData.data === 'object'
                ? attestationData.data
                : attestationData;

            const isAttested = activeAttestation?.status === 'active';
            console.log(`Attestation data for ${address}:`, attestationData);

            // Update the attestation array
            const existing = this.attestations.find((a) => a.address === address);
            if (existing) {
                existing.isAttested = isAttested;
                existing.data = activeAttestation || null;
            } else {
                this.attestations.push({
                    address,
                    isAttested,
                    data: activeAttestation || null,
                });
            }

            console.log(`Attestation updated for ${address}:`, isAttested);
            return isAttested;
        } catch (error: any) {
            console.error('Error checking attestation:', error.message);
            //this.toastrService.error(error.message, `Error fetching attestation for ${address}`);
            return false;
        }
    }

    getAttByAddress(address: string): 'ATTESTED' | 'PENDING' | 'NOT_ATTESTED' {
        if (!this.looping) {
            this.startAttestationUpdateInterval();
        }

        const attestation = this.attestations.find(e => e.address === address);

        console.log('Attestation object:', JSON.stringify(attestation));

        // If no attestation found, return NOT_ATTESTED
        if (!attestation) {
            return 'NOT_ATTESTED';
        }

        // If attestation is pending
        if (attestation.isAttested === 'PENDING') {
            return 'PENDING';
        }

        // Return ATTESTED or NOT_ATTESTED based on status
        return attestation.isAttested ? 'ATTESTED' : 'NOT_ATTESTED';
    }

    private removeAll() {
        this.attestations = [];
    }
    
    private async checkPending() {
        for (const attestation of this.attestations.filter(a => a.isAttested === 'PENDING')) {
            const isAttested = await this.checkAttAddress(attestation.address);
            attestation.isAttested = isAttested || 'PENDING'; // Update to 'true' if attested, else remain 'PENDING'
        }
    }

    setPendingAtt(address: string) {
        const existing = this.attestations.find(a => a.address === address);
        if (existing) {
            existing.isAttested = 'PENDING';
        } else {
            this.attestations.push({ address, isAttested: 'PENDING' });
        }
    }

}
