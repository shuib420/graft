// WebSocketResolver — IResolver implementation for browser extension.
// Connects to a stateless DHT relay server via WebSocket.

import type { IResolver, DHTPutParams, DHTGetResult } from '@kt/core';
import { bytesToHex, hexToBytes } from '@kt/core';

const DEFAULT_RELAYS = ['ws://localhost:8767'];
const REQUEST_TIMEOUT = 30_000;
const RECONNECT_DELAY = 5_000;
const PUT_MAX_RETRIES = 3;
const PUT_RETRY_DELAYS = [5_000, 15_000, 45_000]; // exponential backoff

interface PendingRequest {
  resolve: (data: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class WebSocketResolver implements IResolver {
  private ws: WebSocket | null = null;
  private connected = false;
  private relays: string[];
  private relayIndex = 0;
  private pending = new Map<string, PendingRequest>();
  private msgId = 0;
  private reconnecting = false;
  private destroyed = false;

  constructor(relays?: string[]) {
    this.relays = relays && relays.length > 0 ? relays : DEFAULT_RELAYS;
  }

  async connect(): Promise<void> {
    if (this.connected) return;
    return this.doConnect();
  }

  async disconnect(): Promise<void> {
    this.destroyed = true;
    this.cleanup();
  }

  isConnected(): boolean {
    return this.connected;
  }

  async put(params: DHTPutParams): Promise<string> {
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= PUT_MAX_RETRIES; attempt++) {
      try {
        const msg: Record<string, unknown> = {
          id: this.nextId(),
          action: 'put',
          k: bytesToHex(params.k),
          v: bytesToHex(params.v),
          seq: params.seq,
          sig: bytesToHex(params.sig),
        };
        if (params.salt) {
          msg.salt = bytesToHex(params.salt);
        }
        const res = await this.send(msg);
        if (!res.ok) {
          throw new Error(`DHT put failed: ${res.error}`);
        }
        return res.hash as string;
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < PUT_MAX_RETRIES) {
          const delay = PUT_RETRY_DELAYS[attempt] ?? PUT_RETRY_DELAYS[PUT_RETRY_DELAYS.length - 1];
          console.warn(`[dht-bridge] Put attempt ${attempt + 1} failed, retrying in ${delay}ms...`);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    throw lastError ?? new Error('DHT put failed after retries');
  }

  async get(target: string): Promise<DHTGetResult | null> {
    const msg = {
      id: this.nextId(),
      action: 'get',
      target,
    };
    const res = await this.send(msg);
    if (!res.ok) {
      throw new Error(`DHT get failed: ${res.error}`);
    }
    if (!res.data) return null;
    const d = res.data as {
      k: string;
      v: string;
      seq: number;
      sig: string;
      salt?: string;
    };
    return {
      k: hexToBytes(d.k),
      v: hexToBytes(d.v),
      seq: d.seq,
      sig: hexToBytes(d.sig),
      salt: d.salt ? hexToBytes(d.salt) : undefined,
    };
  }

  // --- Private ---

  private nextId(): string {
    return String(++this.msgId);
  }

  private doConnect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const url = this.relays[this.relayIndex % this.relays.length];
      console.log(`[dht-bridge] Connecting to relay: ${url}`);

      try {
        this.ws = new WebSocket(url);
      } catch (err) {
        reject(err);
        return;
      }

      this.ws.onopen = () => {
        console.log('[dht-bridge] Connected to relay');
        this.connected = true;
        this.reconnecting = false;
        resolve();
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string);
          const req = this.pending.get(data.id);
          if (req) {
            clearTimeout(req.timer);
            this.pending.delete(data.id);
            req.resolve(data);
          }
        } catch (err) {
          console.error('[dht-bridge] Failed to parse message:', err);
        }
      };

      this.ws.onclose = () => {
        this.connected = false;
        console.log('[dht-bridge] Disconnected from relay');
        this.rejectAllPending('WebSocket closed');
        if (!this.destroyed) {
          this.scheduleReconnect();
        }
      };

      this.ws.onerror = (err) => {
        console.error('[dht-bridge] WebSocket error:', err);
        if (!this.connected) {
          reject(new Error('Failed to connect to relay'));
        }
      };
    });
  }

  private scheduleReconnect(): void {
    if (this.reconnecting || this.destroyed) return;
    this.reconnecting = true;
    this.relayIndex++;
    console.log(`[dht-bridge] Reconnecting in ${RECONNECT_DELAY}ms...`);
    setTimeout(() => {
      if (this.destroyed) return;
      this.reconnecting = false;
      this.doConnect().catch((err) => {
        console.error('[dht-bridge] Reconnect failed:', err);
        this.scheduleReconnect();
      });
    }, RECONNECT_DELAY);
  }

  private send(msg: Record<string, unknown>): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Not connected to relay'));
        return;
      }

      const id = msg.id as string;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`DHT request timed out after ${REQUEST_TIMEOUT}ms`));
      }, REQUEST_TIMEOUT);

      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify(msg));
    });
  }

  private rejectAllPending(reason: string): void {
    for (const [id, req] of this.pending) {
      clearTimeout(req.timer);
      req.reject(new Error(reason));
    }
    this.pending.clear();
  }

  private cleanup(): void {
    this.rejectAllPending('Resolver destroyed');
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.connected = false;
  }
}
