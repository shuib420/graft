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
  AddContentSheet,
} from '@kt/ui';
import type { CaptureReadyData } from '@kt/ui';
import { NavigationShell } from './components/NavigationShell';
import { isMobile } from './platform';
import { detectInput, processContent } from './capture/content-processor';
import { initShareReceiver } from './capture/share-receiver';

type Gate = 'loading' | 'setup' | 'unlock' | 'ready';

type View =
  | { type: 'tree' }
  | { type: 'node'; treeId: TreeId; nodeId: NodeId }
  | { type: 'cached-tree'; ownerAddress: Address; treeId: TreeId }
  | { type: 'settings' };

export function App() {
  const sendMessage = useSendMessage();
  const events = usePlatformEvents();
  const [gate, setGate] = useState<Gate>('loading');
  const [view, setView] = useState<View>({ type: 'tree' });
  const [captureData, setCaptureData] = useState<CaptureReadyData | null>(null);
  const [showFollowDialog, setShowFollowDialog] = useState(false);
  const [myAddress, setMyAddress] = useState<string | null>(null);
  const [showDebug, setShowDebug] = useState(false);
  const [showAddContent, setShowAddContent] = useState(false);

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

  // Listen for notifications from backend
  useEffect(() => {
    function onMessage(message: { type: string; data?: CaptureReadyData }) {
      if (message.type === 'CAPTURE_READY' && message.data) {
        setCaptureData(message.data);
      }
    }

    events.addMessageListener(onMessage);
    return () => {
      events.removeMessageListener(onMessage);
    };
  }, [events]);

  // Connect to P2P on unlock + init share receiver
  useEffect(() => {
    if (gate === 'ready') {
      sendMessage('P2P_CONNECT', {}).catch((err: unknown) => {
        console.warn('[app] P2P connect failed:', err);
      });
      // Init Android share intent receiver
      initShareReceiver(sendMessage, (data) => {
        setCaptureData(data);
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

  // Dialogs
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

  const followDialog = showFollowDialog ? (
    <FollowDialog
      onFollowed={() => setShowFollowDialog(false)}
      onCancel={() => setShowFollowDialog(false)}
    />
  ) : null;

  async function handleAddContentResult(data: {
    text?: string;
    base64?: string;
    mimeType?: string;
    fileName?: string;
  }) {
    try {
      const input = detectInput(data);
      const result = await processContent(input, sendMessage);
      setCaptureData(result);
    } catch (err) {
      console.error('[app] Content processing failed:', err);
    } finally {
      setShowAddContent(false);
    }
  }

  const addContentDialog = showAddContent ? (
    <AddContentSheet
      onProcessing={() => {}}
      onResult={handleAddContentResult}
      onCancel={() => setShowAddContent(false)}
    />
  ) : null;

  const debugOverlay = (
    <>
      <button
        class={`debug-toggle${showDebug ? ' active' : ''}`}
        onClick={() => setShowDebug((v) => !v)}
        title="Toggle debug panel"
      >
        {'\uD83D\uDC1B'}
      </button>
      {showDebug && <DebugPanel onClose={() => setShowDebug(false)} />}
    </>
  );

  // Content based on current view
  let content;

  if (view.type === 'cached-tree') {
    content = (
      <CachedTreeView
        ownerAddress={view.ownerAddress}
        treeId={view.treeId}
        onBack={() => setView({ type: 'tree' })}
      />
    );
  } else if (view.type === 'node') {
    content = (
      <NodeDetail
        treeId={view.treeId}
        nodeId={view.nodeId}
        onBack={() => setView({ type: 'tree' })}
        onNavigateToNode={(treeId, nodeId) =>
          setView({ type: 'node', treeId, nodeId })
        }
      />
    );
  } else if (view.type === 'settings') {
    content = (
      <div class="panel">
        <div class="panel-header">
          <div class="flex-row gap-2">
            <button
              class="btn btn-ghost btn-sm"
              onClick={() => setView({ type: 'tree' })}
            >
              &larr; Back
            </button>
            <span class="header-title">Settings</span>
          </div>
        </div>
        <div class="panel-content">
          <div class="empty-state">
            <span class="empty-state-text">Settings coming soon.</span>
          </div>
        </div>
      </div>
    );
  } else {
    content = (
      <div style="flex: 1; overflow-y: auto; display: flex; flex-direction: column;">
        <TreeList
          onSelectNode={(treeId, nodeId) =>
            setView({ type: 'node', treeId, nodeId })
          }
          onAddContent={() => setShowAddContent(true)}
        />
        <FollowSection
          onShowFollowDialog={() => setShowFollowDialog(true)}
          onSelectCachedTree={(ownerAddress, treeId) =>
            setView({ type: 'cached-tree', ownerAddress, treeId })
          }
        />
      </div>
    );
  }

  return (
    <NavigationShell
      mobile={isMobile()}
      onNavigateSettings={() => setView({ type: 'settings' })}
    >
      {content}
      <SeedStatus address={myAddress} />
      {saveDialog}
      {followDialog}
      {addContentDialog}
      {debugOverlay}
    </NavigationShell>
  );
}
