import { HttpClient } from "@angular/common/http";
import { Injectable } from "@angular/core";
import { from, Observable } from "rxjs";
import { environment } from "src/environments/environment";
import { TNETWORK } from "../services/rpc.service";
import { RelayerWsService } from "../services/relayer-ws.service";


@Injectable({
    providedIn: 'root',
})

export class TradeLayerApiService {
    // private NETWORK: TNETWORK = null;
    private apiUrl: string | null = "170.75.170.246:443";

    constructor(
        private http: HttpClient,
        private relayerWsService: RelayerWsService,
    ) {}

    private get apiURL() {
        if (!this.apiUrl) return null;
        return this.apiUrl;
    }

    setApiUrl(value: string | null) {
        this.apiUrl = value;
    }

    private bindRelayerBaseUrl() {
        if (!this.apiURL) throw new Error("Api Url not found");
        this.relayerWsService.setBaseUrl(this.apiURL);
    }

    rpc(method: string, params?: any[]): Observable<{
        data?: any;
        error?: any;
    }> {
        if (typeof method !== "string" || !/^[a-zA-Z0-9_-]+$/.test(method)) {
            throw new Error("Invalid RPC method name");
        }
        this.bindRelayerBaseUrl();
        return from(
            this.relayerWsService.request<{
                data?: any;
                error?: any;
            }>(`/rpc/${encodeURIComponent(method)}`, {
                method: "POST",
                body: { params },
            })
        );
    }

    validateAddress(address: string): Observable<{
        data?: any;
        error?: any;
    }>  {
        this.bindRelayerBaseUrl();
        return from(
            this.relayerWsService.request<{
                data?: any;
                error?: any;
            }>(`/address/validate/${encodeURIComponent(String(address || "").trim())}`, { method: "GET" })
        );
    }

    fundTestnetAddress(address: string): Observable<{
        data?: any;
        error?: any;
    }>  {
        this.bindRelayerBaseUrl();
        return from(
            this.relayerWsService.request<{
                data?: any;
                error?: any;
            }>(`/address/faucet/${encodeURIComponent(String(address || "").trim())}`, { method: "GET" })
        );
    }
}
