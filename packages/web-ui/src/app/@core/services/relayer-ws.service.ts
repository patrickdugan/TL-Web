import { Injectable } from "@angular/core";

type WsRequest = {
  id: string;
  method: string;
  path: string;
  query?: Record<string, any>;
  body?: any;
};

type WsResponse = {
  id?: string;
  ok?: boolean;
  statusCode?: number;
  data?: any;
  error?: any;
};

export type RelayerTransport = {
  wsUrl: string;
  httpUrl: string;
};

const WS_CONNECT_TIMEOUT_MS = 3000;
const DEFAULT_REQUEST_TIMEOUT_MS = 10000;
const MAX_WS_BACKOFF_MS = 30000;

export function selectRelayerTransport(baseUrl: string, pageProtocol: string): RelayerTransport {
  const normalized = /^wss?:\/\//i.test(baseUrl) || /^https?:\/\//i.test(baseUrl)
    ? baseUrl
    : `https://${baseUrl}`;
  const base = new URL(normalized);
  const isHttpsPage = pageProtocol === "https:";
  const path = base.pathname.replace(/\/+$/, "");

  const ws = new URL(base.toString());
  ws.protocol = (base.protocol === "https:" || base.protocol === "wss:" || isHttpsPage) ? "wss:" : "ws:";
  ws.pathname = path.endsWith("/relayer") ? "/ws" : path.endsWith("/ws") ? path : `${path}/ws`;
  ws.search = "";
  ws.hash = "";

  const http = new URL(base.toString());
  if (http.protocol === "wss:") http.protocol = "https:";
  if (http.protocol === "ws:") http.protocol = isHttpsPage ? "https:" : "http:";
  if (isHttpsPage && http.protocol === "http:") http.protocol = "https:";

  return {
    wsUrl: ws.toString(),
    httpUrl: http.toString().replace(/\/+$/, ""),
  };
}

export function wsBackoffMs(failureCount: number): number {
  return Math.min(MAX_WS_BACKOFF_MS, 1000 * Math.pow(2, Math.max(0, failureCount - 1)));
}

@Injectable({
  providedIn: "root",
})
export class RelayerWsService {
  private baseUrl: string | null = null;
  private httpUrl: string | null = null;
  private ws: WebSocket | null = null;
  private wsUrl: string | null = null;
  private connectPromise: Promise<void> | null = null;
  private wsRetryAfter = 0;
  private wsFailureCount = 0;
  private nextId = 1;
  private pending = new Map<
    string,
    { resolve: (value: any) => void; reject: (reason?: any) => void; timeout: any }
  >();

  private sanitizePath(path: string) {
    if (typeof path !== "string" || !path) return null;
    if (!path.startsWith("/") || path.startsWith("//")) return null;
    if (/[\u0000-\u001F\u007F\\]/.test(path)) return null;
    let decoded: string;
    try {
      decoded = decodeURIComponent(path);
    } catch {
      return null;
    }
    if (decoded.includes("\\") || decoded.startsWith("//")) return null;
    const segments = decoded.split("/").filter(Boolean);
    if (segments.some((seg) => seg === "." || seg === "..")) return null;
    return path;
  }

  setBaseUrl(url: string | null) {
    const normalized = url?.trim() || null;
    if (normalized === this.baseUrl) return;

    this.baseUrl = normalized;
    if (normalized) {
      const transport = selectRelayerTransport(normalized, this.pageProtocol());
      this.wsUrl = transport.wsUrl;
      this.httpUrl = transport.httpUrl;
    } else {
      this.wsUrl = null;
      this.httpUrl = null;
    }
    this.wsRetryAfter = 0;
    this.wsFailureCount = 0;
    this.teardownSocket();
  }

  async request<T = any>(
    path: string,
    opts?: { method?: string; query?: Record<string, any>; body?: any; timeoutMs?: number }
  ): Promise<T> {
    if (!this.baseUrl || !this.wsUrl) {
      throw new Error("Relayer base URL is not configured");
    }

    const requestPath = this.sanitizePath(path);
    if (!requestPath) {
      throw new Error("Invalid relayer request path");
    }
    const payload: WsRequest = {
      id: String(this.nextId++),
      method: (opts?.method || (opts?.body ? "POST" : "GET")).toUpperCase(),
      path: requestPath,
      query: opts?.query,
      body: opts?.body,
    };

    const timeoutMs = opts?.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    if (this.shouldTryWebSocket()) {
      try {
        await this.ensureConnected();
        const result = await this.sendWsRequest<T>(payload, timeoutMs);
        this.markWsHealthy();
        return result;
      } catch (wsError) {
        this.markWsFailure();
        console.warn("[relayer-ws] WS request failed; falling back to HTTP", wsError);
      }
    }

    return this.requestHttp<T>(payload, timeoutMs);
  }

  private sendWsRequest<T>(payload: WsRequest, timeoutMs: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = payload.id as string;
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Relayer WS timeout for ${payload.path}`));
      }, timeoutMs);

      this.pending.set(id, { resolve, reject, timeout });
      this.ws?.send(JSON.stringify(payload));
    });
  }

  private async requestHttp<T>(payload: WsRequest, timeoutMs: number): Promise<T> {
    if (!this.httpUrl) throw new Error("Relayer base URL is not configured");

    const baseUrl = this.httpBaseForPath(payload.path || "/");
    const parsedBase = new URL(baseUrl);
    const url = new URL(`${baseUrl}${payload.path}`);
    if (url.origin !== parsedBase.origin) {
      throw new Error("Relayer request path attempted cross-origin navigation");
    }
    for (const [key, value] of Object.entries(payload.query || {})) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value));
    }

    const controller = typeof AbortController === "undefined" ? null : new AbortController();
    const timeout = setTimeout(() => controller?.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(url.toString(), {
        method: payload.method || "GET",
        headers: { "content-type": "application/json" },
        body: payload.method === "GET" || payload.method === "HEAD"
          ? undefined
          : JSON.stringify(payload.body ?? {}),
        signal: controller?.signal,
      });
    } catch (error) {
      if (controller?.signal.aborted) {
        throw new Error(`Relayer HTTP timeout for ${payload.path}`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
    const text = await response.text();
    let parsed: any = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {}

    if (!response.ok) {
      throw new Error(parsed?.error || parsed?.message || text || `Relayer HTTP ${response.status}`);
    }

    return parsed as T;
  }

  private async ensureConnected(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connectPromise) return this.connectPromise;
    if (!this.wsUrl) throw new Error("Relayer WS URL is not configured");

    this.connectPromise = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl as string);
      this.ws = ws;
      let connectTimeout: any = null;
      let settled = false;

      const failConnect = (message: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);
        if (this.ws === ws) this.ws = null;
        this.connectPromise = null;
        reject(new Error(message));
      };

      connectTimeout = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        failConnect("Relayer WS connection timed out");
      }, WS_CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(connectTimeout);
        this.connectPromise = null;
        resolve();
      };

      ws.onmessage = (event) => this.handleMessage(event.data);

      ws.onerror = () => failConnect("Failed to connect to relayer WS");

      ws.onclose = () => {
        this.rejectAllPending("Relayer WS disconnected");
        failConnect("Relayer WS disconnected");
        if (this.ws === ws) this.ws = null;
      };
    });

    return this.connectPromise;
  }

  private handleMessage(raw: any) {
    let msg: WsResponse;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (!msg.id) return;
    const pending = this.pending.get(msg.id);
    if (!pending) return;

    clearTimeout(pending.timeout);
    this.pending.delete(msg.id);

    if (msg.ok) {
      pending.resolve(msg.data);
    } else {
      pending.reject(new Error(msg.error || "Relayer WS request failed"));
    }
  }

  private teardownSocket() {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connectPromise = null;
    this.rejectAllPending("Relayer WS reconfigured");
  }

  private rejectAllPending(reason: string) {
    for (const [, pending] of this.pending.entries()) {
      clearTimeout(pending.timeout);
      pending.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private shouldTryWebSocket(): boolean {
    return !!this.wsUrl && Date.now() >= this.wsRetryAfter;
  }

  private markWsFailure() {
    this.wsFailureCount += 1;
    this.wsRetryAfter = Date.now() + wsBackoffMs(this.wsFailureCount);
    this.teardownSocket();
  }

  private markWsHealthy() {
    this.wsFailureCount = 0;
    this.wsRetryAfter = 0;
  }

  private pageProtocol(): string {
    return typeof location === "undefined" ? "http:" : location.protocol;
  }

  private httpBaseForPath(path: string): string {
    const trimmed = (this.httpUrl || "").replace(/\/+$/, "");
    if (/^\/(address|tx|chain)\//.test(path)) {
      return trimmed.replace(/\/relayer$/, "");
    }
    return trimmed;
  }
}
