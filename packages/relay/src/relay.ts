// DHTRelay — stateless WebSocket-to-DHT bridge.
// Receives JSON messages over WS, performs BEP 44 mutable operations on the DHT.

import DHT from 'bittorrent-dht';
import { WebSocketServer, WebSocket } from 'ws';

interface RelayMessage {
  id: string;
  action: 'put' | 'get' | 'ping';
  // put params (hex-encoded)
  k?: string;
  v?: string;
  seq?: number;
  sig?: string;
  salt?: string;
  // get params (hex-encoded)
  target?: string;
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

  constructor(options: DHTRelayOptions) {
    const { wsPort, dhtPort } = options;

    this.dht = new DHT({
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
          const response = await this.handleMessage(msg);
          ws.send(JSON.stringify(response));
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          console.error('[relay] Message error:', errMsg);
          // Try to send error response; if we can't parse id, use empty string
          try {
            ws.send(JSON.stringify({ id: '', ok: false, error: errMsg }));
          } catch {
            // ws may be closed
          }
        }
      });

      ws.on('close', () => {
        console.log('[relay] Client disconnected');
      });

      ws.on('error', (err) => {
        console.error('[relay] WebSocket error:', err.message);
      });
    });

    this.wss.on('error', (err) => {
      console.error('[relay] WebSocket server error:', err.message);
    });
  }

  private async handleMessage(msg: RelayMessage): Promise<RelayResponse> {
    await this.ready;

    switch (msg.action) {
      case 'ping':
        return { id: msg.id, ok: true, pong: true };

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
          this.dht.put(putOpts, (err: Error | null, hash: Buffer) => {
            if (err) {
              resolve({ id: msg.id, ok: false, error: err.message });
            } else {
              resolve({ id: msg.id, ok: true, hash: hash.toString('hex') });
            }
          });
        });
      }

      case 'get': {
        if (!msg.target) {
          return { id: msg.id, ok: false, error: 'Missing target' };
        }

        return new Promise<RelayResponse>((resolve) => {
          this.dht.get(Buffer.from(msg.target!, 'hex'), (err: Error | null, res: any) => {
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

  async destroy(): Promise<void> {
    this.wss.close();
    this.dht.destroy();
  }
}
