import { useState, useEffect, useCallback } from 'preact/hooks';
import type { Follow, CachedTree, TreeId, Address } from '@kt/core';
import { useSendMessage, usePlatformEvents } from '../messaging';

function timeAgo(timestamp: number): string {
  if (timestamp === 0) return 'never';
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function avatarColor(address: string): string {
  // Generate a deterministic color from the address
  let hash = 0;
  for (let i = 0; i < 8; i++) {
    hash = ((hash << 5) - hash + address.charCodeAt(i)) | 0;
  }
  const hue = Math.abs(hash) % 360;
  return `hsl(${hue}, 45%, 55%)`;
}

interface FollowSectionProps {
  onShowFollowDialog: () => void;
  onSelectCachedTree: (ownerAddress: Address, treeId: TreeId) => void;
}

export function FollowSection({ onShowFollowDialog, onSelectCachedTree }: FollowSectionProps) {
  const sendMessage = useSendMessage();
  const events = usePlatformEvents();
  const [follows, setFollows] = useState<Follow[]>([]);
  const [expandedFollows, setExpandedFollows] = useState<Set<string>>(new Set());
  const [cachedTreesMap, setCachedTreesMap] = useState<Map<string, CachedTree[]>>(new Map());
  const [confirmUnfollow, setConfirmUnfollow] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const loadFollows = useCallback(async () => {
    try {
      const result = await sendMessage('FOLLOW_LIST', {});
      setFollows(result);
    } catch (err) {
      console.error('Failed to load follows:', err);
    }
  }, [sendMessage]);

  useEffect(() => {
    loadFollows();
  }, [loadFollows]);

  // Reload cached trees for all expanded follows
  const reloadExpandedCachedTrees = useCallback(async (addresses: Set<string>) => {
    for (const address of addresses) {
      try {
        const trees = await sendMessage('CACHED_TREES_LIST', { ownerAddress: address });
        setCachedTreesMap((prev) => {
          const updated = new Map(prev);
          updated.set(address, trees);
          return updated;
        });
      } catch (err) {
        console.error('Failed to reload cached trees for', address, err);
      }
    }
  }, [sendMessage]);

  // Listen for FOLLOW_CHANGED notifications from background
  useEffect(() => {
    function onMessage(message: { type: string }) {
      if (message.type === 'FOLLOW_CHANGED') {
        loadFollows();
        // Reload cached trees for expanded follows
        if (expandedFollows.size > 0) {
          reloadExpandedCachedTrees(expandedFollows);
        }
      }
    }

    events.addMessageListener(onMessage);
    return () => {
      events.removeMessageListener(onMessage);
    };
  }, [loadFollows, expandedFollows, reloadExpandedCachedTrees, events]);

  async function toggleFollow(address: string) {
    const next = new Set(expandedFollows);
    if (next.has(address)) {
      next.delete(address);
    } else {
      next.add(address);
      // Load cached trees if not already loaded
      if (!cachedTreesMap.has(address)) {
        try {
          const trees = await sendMessage('CACHED_TREES_LIST', { ownerAddress: address });
          setCachedTreesMap((prev) => {
            const updated = new Map(prev);
            updated.set(address, trees);
            return updated;
          });
        } catch (err) {
          console.error('Failed to load cached trees:', err);
        }
      }
    }
    setExpandedFollows(next);
  }

  async function checkNow() {
    setChecking(true);
    try {
      await sendMessage('FOLLOW_CHECK_UPDATES', {});
      await loadFollows();
      // Reload cached trees for expanded follows
      if (expandedFollows.size > 0) {
        await reloadExpandedCachedTrees(expandedFollows);
      }
    } catch (err) {
      console.error('Failed to check follow updates:', err);
    } finally {
      setChecking(false);
    }
  }

  async function handleUnfollow(address: string) {
    try {
      await sendMessage('FOLLOW_REMOVE', { address });
      setConfirmUnfollow(null);
      await loadFollows();
    } catch (err) {
      console.error('Failed to unfollow:', err);
    }
  }

  if (follows.length === 0) {
    return (
      <div class="follow-section">
        <div class="tree-section flex-row" style="justify-content: space-between;">
          <span>FOLLOWING</span>
          <div class="flex-row gap-1">
            <button
              class="btn btn-ghost btn-sm"
              onClick={onShowFollowDialog}
            >
              + Follow
            </button>
          </div>
        </div>
        <div class="empty-state" style="padding: var(--space-4);">
          <div class="empty-state-text" style="font-size: var(--text-sm);">
            Follow users to see their public trees.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div class="follow-section">
      <div class="tree-section flex-row" style="justify-content: space-between;">
        <span>FOLLOWING</span>
        <div class="flex-row gap-1">
          <button
            class="btn btn-ghost btn-sm"
            onClick={checkNow}
            disabled={checking}
            title="Check for updates now"
          >
            {checking ? 'Checking...' : 'Refresh'}
          </button>
          <button
            class="btn btn-ghost btn-sm"
            onClick={onShowFollowDialog}
          >
            + Follow
          </button>
        </div>
      </div>

      <ul class="tree-view" role="list">
        {follows.map((follow) => {
          const isExpanded = expandedFollows.has(follow.address);
          const cached = cachedTreesMap.get(follow.address) ?? [];
          const initial = (follow.displayName || follow.address)[0].toUpperCase();

          return (
            <li key={follow.address}>
              <div
                class="follow-item"
                onClick={() => toggleFollow(follow.address)}
              >
                <span
                  class="follow-avatar"
                  style={`background: ${avatarColor(follow.address)}`}
                >
                  {initial}
                </span>
                <div class="follow-info">
                  <span class="follow-name truncate">
                    {follow.displayName || follow.address.slice(0, 16) + '...'}
                  </span>
                  <span class="follow-meta">
                    {follow.trackedTrees.length} trees
                    {' \u00B7 '}
                    checked {timeAgo(follow.lastChecked)}
                  </span>
                </div>
                {confirmUnfollow === follow.address ? (
                  <div class="flex-row gap-1" onClick={(e: Event) => e.stopPropagation()}>
                    <button
                      class="btn btn-danger btn-sm"
                      onClick={() => handleUnfollow(follow.address)}
                    >
                      Unfollow
                    </button>
                    <button
                      class="btn btn-ghost btn-sm"
                      onClick={() => setConfirmUnfollow(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    class="btn btn-ghost btn-sm follow-unfollow"
                    onClick={(e: Event) => {
                      e.stopPropagation();
                      setConfirmUnfollow(follow.address);
                    }}
                    title="Unfollow"
                  >
                    {'\u2715'}
                  </button>
                )}
              </div>

              {isExpanded && (
                <ul class="tree-group" role="group">
                  {cached.length === 0 ? (
                    <li>
                      <div class="tree-item">
                        <span class="tree-item-toggle hidden">{'\u25B6'}</span>
                        <span class="tree-item-meta">No cached trees</span>
                      </div>
                    </li>
                  ) : (
                    cached.map((ct) => (
                      <li key={ct.treeId}>
                        <div
                          class="tree-item cached-tree-item"
                          tabIndex={0}
                          onClick={() => onSelectCachedTree(follow.address, ct.treeId)}
                        >
                          <span class="tree-item-toggle hidden">{'\u25B6'}</span>
                          <span class="tree-item-icon">{'\u{1F310}'}</span>
                          <span class="tree-item-label">
                            {ct.treeName || ct.treeId}
                          </span>
                          <span class="tree-item-meta">
                            {ct.pinned ? '\u{1F4CC}' : ''}
                          </span>
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
