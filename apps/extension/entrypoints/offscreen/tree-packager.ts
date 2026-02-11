// TreePackager — serializes trees and forests into File[] arrays for WebTorrent seeding.

import type { Tree, Forest } from '@kt/core';

type BlobGetter = (hash: string) => Promise<{ data: Uint8Array; mimeType: string } | null>;

/**
 * Select an appropriate piece length for torrent based on total size.
 * Follows heuristic from SPEC-003 §5.3.
 */
function selectPieceLength(totalSize: number): number {
  if (totalSize < 64 * 1024) return 16 * 1024;        // < 64KB → 16KB pieces
  if (totalSize < 512 * 1024) return 32 * 1024;       // < 512KB → 32KB pieces
  if (totalSize < 4 * 1024 * 1024) return 64 * 1024;  // < 4MB → 64KB pieces
  if (totalSize < 16 * 1024 * 1024) return 128 * 1024; // < 16MB → 128KB pieces
  return 256 * 1024;                                    // >= 16MB → 256KB pieces
}

/**
 * Extension for a given MIME type.
 */
function mimeToExt(mimeType: string): string {
  const map: Record<string, string> = {
    'text/html': '.html',
    'text/plain': '.txt',
    'text/uri-list': '.uri',
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/svg+xml': '.svg',
    'application/pdf': '.pdf',
    'application/json': '.json',
    'audio/mpeg': '.mp3',
    'video/mp4': '.mp4',
  };
  return map[mimeType] || '.bin';
}

export class TreePackager {
  /**
   * Package a tree and its blob content into File[] for seeding.
   * Layout: `<treeId>/tree.json` + `<treeId>/snippets/<nodeId>/<filename>`
   */
  async packageTree(tree: Tree, blobGetter: BlobGetter): Promise<{ files: File[]; pieceLength: number }> {
    const files: File[] = [];
    let totalSize = 0;

    // 1. tree.json — the tree metadata and structure (sans blob data)
    const treeJson = JSON.stringify(tree, null, 0);
    const treeJsonBytes = new TextEncoder().encode(treeJson);
    files.push(new File([treeJsonBytes], `${tree.id}/tree.json`, { type: 'application/json' }));
    totalSize += treeJsonBytes.byteLength;

    // 2. Blob files for each snip
    for (const [nodeId, node] of Object.entries(tree.nodes)) {
      if (node.type !== 'snip' || !node.snip) continue;

      for (const snipFile of node.snip.files) {
        const blob = await blobGetter(snipFile.sha256);
        if (!blob) continue;

        const ext = mimeToExt(blob.mimeType);
        const filename = `${snipFile.role}${ext}`;
        const path = `${tree.id}/snippets/${nodeId}/${filename}`;
        files.push(new File([blob.data as BlobPart], path, { type: blob.mimeType }));
        totalSize += blob.data.byteLength;
      }
    }

    return { files, pieceLength: selectPieceLength(totalSize) };
  }

  /**
   * Package a forest manifest into File[] for seeding.
   * Layout: just `forest.json`.
   */
  packageForest(forest: Forest): { files: File[]; pieceLength: number } {
    // Safety filter: never serialize non-public trees, even if caller passes them
    const safeForest: Forest = {
      ...forest,
      trees: forest.trees.filter((t) => t.visibility === 'public'),
    };
    const forestJson = JSON.stringify(safeForest, null, 0);
    const forestJsonBytes = new TextEncoder().encode(forestJson);
    const files = [new File([forestJsonBytes], 'forest.json', { type: 'application/json' })];
    return { files, pieceLength: selectPieceLength(forestJsonBytes.byteLength) };
  }
}
