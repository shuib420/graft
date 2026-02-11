// DHTRelay — stateless WebSocket-to-DHT bridge with push notifications.
// Receives JSON messages over WS, performs BEP 44 mutable operations on the DHT.
// Clients can subscribe to targets and get notified on updates.

import DHT from 'bittorrent-dht';
import { WebSocketServer, WebSocket } from 'ws';
import nacl from 'tweetnacl';

interface RelayMessage {
  id: string;
  action: 'put' | 'get' | 'ping' | 'subscribe' | 'unsubscribe';
  // put params (hex-encoded)
  k?: string;
  v?: string;
  seq?: number;
  sig?: string;
  salt?: string;
  // get/subscribe params (hex-encoded)
  target?: string;
  // subscribe: list of targets
  targets?: string[];
}

interface RelayResponse {
  id: string;
  ok: boolean;
  hash?: string;
  data?: {
    k: string;
    v: string;
    seq: number;
    sig: string;
    salt?: string;
  };
  pong?: boolean;
  error?: string;
}

// Push notification sent to subscribers when a target is updated
interface PushNotification {
  type: 'update';
  target: string;
  seq: number;
  v: string;
}

export interface DHTRelayOptions {
  /** Port for the WebSocket server. Default: 8767. */
  wsPort: number;
  /** Port for the DHT node. Default: 20000. */
  dhtPort: number;
}

export class DHTRelay {
  private dht: InstanceType<typeof DHT>;
  private wss: WebSocketServer;
  private ready: Promise<void>;
  // target → set of subscribed WebSocket clients
  private subscriptions = new Map<string, Set<WebSocket>>();

  constructor(options: DHTRelayOptions) {
    const { wsPort, dhtPort } = options;

    this.dht = new DHT({
      verify: (sig: Buffer, msg: Buffer, pubKey: Buffer) => {
        return nacl.sign.detached.verify(
          new Uint8Array(msg),
          new Uint8Array(sig),
          new Uint8Array(pubKey),
        );
      },
      bootstrap: [
        'router.bittorrent.com:6881',
        'dht.transmissionbt.com:6881',
        'router.utorrent.com:6881',
      ],
    });

    this.dht.listen(dhtPort);

    this.ready = new Promise<void>((resolve) => {
      this.dht.on('ready', () => {
        console.log(`[relay] DHT ready on port ${dhtPort}`);
        resolve();
      });
    });

    this.wss = new WebSocketServer({ port: wsPort });
    console.log(`[relay] WebSocket server listening on port ${wsPort}`);

    this.wss.on('connection', (ws) => {
      console.log('[relay] Client connected');

      ws.on('message', async (raw) => {
        try {
          const msg: RelayMessage = JSON.parse(raw.toString());
          const response = await this.handleMessage(msg, ws);
          ws.send(JSON.stringify(response));
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          console.error('[relay] Message error:', errMsg);
          try {
            ws.send(JSON.stringify({ id: '', ok: false, error: errMsg }));
          } catch {
            // ws may be closed
          }
        }
      });

      ws.on('close', () => {
        console.log('[relay] Client disconnected');
        // Remove from all subscriptions
        for (const [target, clients] of this.subscriptions) {
          clients.delete(ws);
          if (clients.size === 0) {
            this.subscriptions.delete(target);
          }
        }
      });

      ws.on('error', (err) => {
        console.error('[relay] WebSocket error:', err.message);
      });
    });

    this.wss.on('error', (err) => {
      console.error('[relay] WebSocket server error:', err.message);
    });
  }

  private async handleMessage(msg: RelayMessage, sender: WebSocket): Promise<RelayResponse> {
    await this.ready;

    switch (msg.action) {
      case 'ping':
        return { id: msg.id, ok: true, pong: true };

      case 'subscribe': {
        const targets = msg.targets ?? (msg.target ? [msg.target] : []);
        for (const target of targets) {
          let clients = this.subscriptions.get(target);
          if (!clients) {
            clients = new Set();
            this.subscriptions.set(target, clients);
          }
          clients.add(sender);
        }
        console.log(`[relay] Client subscribed to ${targets.length} targets (total subs: ${this.subscriptions.size})`);
        return { id: msg.id, ok: true };
      }

      case 'unsubscribe': {
        const targets = msg.targets ?? (msg.target ? [msg.target] : []);
        for (const target of targets) {
          const clients = this.subscriptions.get(target);
          if (clients) {
            clients.delete(sender);
            if (clients.size === 0) this.subscriptions.delete(target);
          }
        }
        return { id: msg.id, ok: true };
      }

      case 'put': {
        if (!msg.k || !msg.v || msg.seq === undefined || !msg.sig) {
          return { id: msg.id, ok: false, error: 'Missing put params' };
        }
        const putOpts: Record<string, unknown> = {
          k: Buffer.from(msg.k, 'hex'),
          v: Buffer.from(msg.v, 'hex'),
          seq: msg.seq,
          sig: Buffer.from(msg.sig, 'hex'),
        };
        if (msg.salt) {
          putOpts.salt = Buffer.from(msg.salt, 'hex');
        }

        return new Promise<RelayResponse>((resolve) => {
          const timer = setTimeout(() => {
            resolve({ id: msg.id, ok: false, error: 'DHT put timed out' });
          }, 30_000);

          this.dht.put(putOpts, (err: Error | null, hash: Buffer) => {
            clearTimeout(timer);
            if (err) {
              resolve({ id: msg.id, ok: false, error: err.message });
            } else {
              const targetHex = hash.toString('hex');
              resolve({ id: msg.id, ok: true, hash: targetHex });

              // Notify subscribers of this target (except the sender)
              this.notifySubscribers(targetHex, msg.seq!, msg.v!, sender);
            }
          });
        });
      }

      case 'get': {
        if (!msg.target) {
          return { id: msg.id, ok: false, error: 'Missing target' };
        }

        return new Promise<RelayResponse>((resolve) => {
          const timer = setTimeout(() => {
            resolve({ id: msg.id, ok: false, error: 'DHT get timed out' });
          }, 30_000);

          this.dht.get(Buffer.from(msg.target!, 'hex'), (err: Error | null, res: any) => {
            clearTimeout(timer);
            if (err) {
              resolve({ id: msg.id, ok: false, error: err.message });
            } else if (!res) {
              resolve({ id: msg.id, ok: true, data: undefined });
            } else {
              resolve({
                id: msg.id,
                ok: true,
                data: {
                  k: Buffer.from(res.k).toString('hex'),
                  v: Buffer.from(res.v).toString('hex'),
                  seq: res.seq,
                  sig: Buffer.from(res.sig).toString('hex'),
                  salt: res.salt ? Buffer.from(res.salt).toString('hex') : undefined,
                },
              });
            }
          });
        });
      }

      default:
        return { id: msg.id, ok: false, error: `Unknown action: ${(msg as any).action}` };
    }
  }

  /**
   * Push notification to all clients subscribed to a target,
   * except the sender (they already know about the update).
   */
  private notifySubscribers(target: string, seq: number, v: string, sender: WebSocket): void {
    const clients = this.subscriptions.get(target);
    if (!clients || clients.size === 0) return;

    const notification: PushNotification = { type: 'update', target, seq, v };
    const payload = JSON.stringify(notification);

    let notified = 0;
    for (const ws of clients) {
      if (ws === sender) continue;
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
        notified++;
      }
    }
    if (notified > 0) {
      console.log(`[relay] Notified ${notified} subscriber(s) of update to ${target.slice(0, 16)}...`);
    }
  }

  async destroy(): Promise<void> {
    this.subscriptions.clear();
    this.wss.close();
    this.dht.destroy();
  }
}
