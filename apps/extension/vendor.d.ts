declare module 'webtorrent' {
  export default class WebTorrent {
    constructor(opts?: Record<string, unknown>);
    seed(
      input: File | File[] | Blob | Blob[],
      opts?: Record<string, unknown>,
      cb?: (torrent: WebTorrent.Torrent) => void,
    ): WebTorrent.Torrent;
    add(
      torrentId: string | Buffer | Uint8Array,
      opts?: Record<string, unknown>,
      cb?: (torrent: WebTorrent.Torrent) => void,
    ): WebTorrent.Torrent;
    get(torrentId: string): WebTorrent.Torrent | null;
    remove(torrentId: string | WebTorrent.Torrent, cb?: (err?: Error) => void): void;
    destroy(cb?: (err?: Error) => void): void;
    readonly torrents: WebTorrent.Torrent[];
    on(event: string, cb: (...args: any[]) => void): this;
  }

  namespace WebTorrent {
    interface Torrent {
      infoHash: string;
      magnetURI: string;
      files: TorrentFile[];
      uploaded: number;
      numPeers: number;
      ready: boolean;
      on(event: string, cb: (...args: unknown[]) => void): this;
      destroy(cb?: (err?: Error) => void): void;
    }

    interface TorrentFile {
      name: string;
      path: string;
      length: number;
      arrayBuffer(): Promise<ArrayBuffer>;
      blob(): Promise<Blob>;
      text(): Promise<string>;
    }
  }
}

declare module 'bencode' {
  export function encode(data: unknown): Buffer;
  export function decode(data: Uint8Array | Buffer, encoding?: string): unknown;
}
