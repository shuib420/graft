import { useState, useEffect } from 'preact/hooks';
import type { TreeId, NodeId, Address } from '@kt/core';
import {
  useSendMessage,
  usePlatformEvents,
  TreeList,
  NodeDetail,
  SetupScreen,
  UnlockScreen,
  SaveSnipDialog,
  FollowSection,
  FollowDialog,
  SeedStatus,
  CachedTreeView,
  DebugPanel,
} from '@kt/ui';
import type { CaptureReadyData } from '@kt/ui';
import { getAndDrainLogs } from '../../lib/debug/log-interceptor';
import { installLogInterceptor } from '../../lib/debug/log-interceptor';

installLogInterceptor('sidepanel');

type Gate = 'loading' | 'setup' | 'unlock' | 'ready';

type View =
  | { type: 'tree' }
  | { type: 'node'; treeId: TreeId; nodeId: NodeId }
  | { type: 'cached-tree'; ownerAddress: Address; treeId: TreeId };

export function App() {
  const sendMessage = useSendMessage();
  const events = usePlatformEvents();
  const [gate, setGate] = useState<Gate>('loading');
  const [view, setView] = useState<View>({ type: 'tree' });
  const [captureData, setCaptureData] = useState<CaptureReadyData | null>(null);
  const [showFollowDialog, setShowFollowDialog] = useState(false);
  const [myAddress, setMyAddress] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);

  function checkIdentity() {
    sendMessage('IDENTITY_STATUS', {}).then((status) => {
      if (!status.isSetUp) setGate('setup');
      else if (!status.isUnlocked) setGate('unlock');
      else {
        setGate('ready');
        if (status.address) setMyAddress(status.address);
      }
    }).catch(() => {
      setGate('setup');
    });
  }

  useEffect(() => {
    checkIdentity();
  }, []);

  // Listen for CAPTURE_READY from background
  useEffect(() => {
    function onMessage(message: { type: string; data?: unknown }) {
      if (message.type === 'CAPTURE_READY' && message.data) {
        setCaptureData(message.data as CaptureReadyData);
      }
    }

    events.addMessageListener(onMessage);
    return () => {
      events.removeMessageListener(onMessage);
    };
  }, [events]);

  // Connect to P2P relay on unlock
  useEffect(() => {
    if (gate === 'ready') {
      sendMessage('P2P_CONNECT', {}).catch((err: unknown) => {
        console.warn('[sidepanel] P2P connect failed (relay may not be running):', err);
      });
    }
  }, [gate, sendMessage]);

  if (gate === 'loading') {
    return (
      <div class="panel">
        <div class="empty-state">
          <span class="empty-state-text">Loading...</span>
        </div>
      </div>
    );
  }

  if (gate === 'setup') {
    return <SetupScreen onComplete={() => checkIdentity()} />;
  }

  if (gate === 'unlock') {
    return <UnlockScreen onUnlocked={() => checkIdentity()} />;
  }

  // SaveSnipDialog overlays on top of current view
  const saveDialog = captureData ? (
    <SaveSnipDialog
      captureResult={captureData.captureResult}
      snipData={captureData.snipData}
      onSaved={() => {
        setCaptureData(null);
        setView({ type: 'tree' });
      }}
      onCancel={() => setCaptureData(null)}
    />
  ) : null;

  // Follow dialog overlay
  const followDialog = showFollowDialog ? (
    <FollowDialog
      onFollowed={() => setShowFollowDialog(false)}
      onCancel={() => setShowFollowDialog(false)}
    />
  ) : null;

  // Debug panel overlay
  const debugOverlay = (
    <>
      <button
        class={`debug-toggle${showDebug ? ' active' : ''}`}
        onClick={() => setShowDebug((v) => !v)}
        title="Toggle debug panel"
      >
        {'\uD83D\uDC1B'}
      </button>
      {showDebug && (
        <DebugPanel
          onClose={() => setShowDebug(false)}
          getLocalLogs={getAndDrainLogs}
        />
      )}
    </>
  );

  if (view.type === 'cached-tree') {
    return (
      <div style="height: 100%; display: flex; flex-direction: column;">
        <CachedTreeView
          ownerAddress={view.ownerAddress}
          treeId={view.treeId}
          onBack={() => setView({ type: 'tree' })}
        />
        {saveDialog}
        {followDialog}
        {debugOverlay}
      </div>
    );
  }

  if (view.type === 'node') {
    return (
      <div style="height: 100%; display: flex; flex-direction: column;">
        <NodeDetail
          treeId={view.treeId}
          nodeId={view.nodeId}
          onBack={() => setView({ type: 'tree' })}
          onNavigateToNode={(treeId, nodeId) =>
            setView({ type: 'node', treeId, nodeId })
          }
        />
        {saveDialog}
        {followDialog}
        {debugOverlay}
      </div>
    );
  }

  return (
    <div style="height: 100%; display: flex; flex-direction: column;">
      <div style="flex: 1; overflow-y: auto; display: flex; flex-direction: column;">
        <TreeList
          onSelectNode={(treeId, nodeId) =>
            setView({ type: 'node', treeId, nodeId })
          }
        />
        <FollowSection
          onShowFollowDialog={() => setShowFollowDialog(true)}
          onSelectCachedTree={(ownerAddress, treeId) =>
            setView({ type: 'cached-tree', ownerAddress, treeId })
          }
        />
      </div>
      <SeedStatus address={myAddress} />
      {saveDialog}
      {followDialog}
      {debugOverlay}
    </div>
  );
}
