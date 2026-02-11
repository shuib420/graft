// WebSocketResolver — IResolver implementation for browser extension.
// Connects to a stateless DHT relay server via WebSocket.
// Supports subscribing to targets for push notifications.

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

// Push notification from relay when a subscribed target is updated
export interface UpdateNotification {
  target: string;
  seq: number;
  v: string; // hex-encoded new value (infohash)
}

export type UpdateHandler = (notification: UpdateNotification) => void;

export class WebSocketResolver implements IResolver {
  private ws: WebSocket | null = null;
  private connected = false;
  private relays: string[];
  private relayIndex = 0;
  private pending = new Map<string, PendingRequest>();
  private msgId = 0;
  private reconnecting = false;
  private destroyed = false;
  private subscribedTargets = new Set<string>();
  private updateHandler: UpdateHandler | null = null;

  constructor(relays?: string[]) {
    this.relays = relays && relays.length > 0 ? relays : DEFAULT_RELAYS;
  }

  /**
   * Set handler for push notifications from the relay.
   * Called when a subscribed target gets updated by another client.
   */
  onUpdate(handler: UpdateHandler): void {
    this.updateHandler = handler;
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

  /**
   * Subscribe to push notifications for DHT targets.
   * When another client publishes to any of these targets, we get notified.
   */
  async subscribe(targets: string[]): Promise<void> {
    for (const t of targets) this.subscribedTargets.add(t);
    if (!this.connected) return;
    const msg = {
      id: this.nextId(),
      action: 'subscribe',
      targets,
    };
    await this.send(msg);
    console.log(`[dht-bridge] Subscribed to ${targets.length} targets`);
  }

  async unsubscribe(targets: string[]): Promise<void> {
    for (const t of targets) this.subscribedTargets.delete(t);
    if (!this.connected) return;
    const msg = {
      id: this.nextId(),
      action: 'unsubscribe',
      targets,
    };
    await this.send(msg).catch(() => {}); // best-effort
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
        console.log(`[dht-bridge] PUT seq=${params.seq} v=${(msg.v as string).slice(0, 16)}...`);
        const res = await this.send(msg);
        if (!res.ok) {
          throw new Error(`DHT put failed: ${res.error}`);
        }
        console.log(`[dht-bridge] PUT success, hash=${res.hash}`);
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
    console.log(`[dht-bridge] GET target=${target}`);
    const msg = {
      id: this.nextId(),
      action: 'get',
      target,
    };
    const res = await this.send(msg);
    if (!res.ok) {
      console.warn(`[dht-bridge] GET failed: ${res.error}`);
      throw new Error(`DHT get failed: ${res.error}`);
    }
    if (!res.data) {
      console.log('[dht-bridge] GET returned no data (not found in DHT)');
      return null;
    }
    console.log(`[dht-bridge] GET success: seq=${(res.data as any).seq}`);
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

        // Re-subscribe to all targets after reconnect
        if (this.subscribedTargets.size > 0) {
          const targets = Array.from(this.subscribedTargets);
          this.send({
            id: this.nextId(),
            action: 'subscribe',
            targets,
          }).then(() => {
            console.log(`[dht-bridge] Re-subscribed to ${targets.length} targets after reconnect`);
          }).catch((err) => {
            console.warn('[dht-bridge] Failed to re-subscribe after reconnect:', err);
          });
        }
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data as string);

          // Check if this is a push notification (no id, has type: 'update')
          if (data.type === 'update' && data.target) {
            console.log(`[dht-bridge] Push notification: target=${data.target.slice(0, 16)}... seq=${data.seq}`);
            if (this.updateHandler) {
              this.updateHandler(data as UpdateNotification);
            }
            return;
          }

          // Regular request/response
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
    for (const [_id, req] of this.pending) {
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
