import { h } from 'preact';
import { useState, useEffect } from 'preact/hooks';
import type { TreeId, NodeId } from '@kt/core';
import { sendMessage } from '../../lib/messages';
import type { CaptureReadyData } from '../../lib/messages';
import { TreeList } from './components/TreeList';
import { NodeDetail } from './components/NodeDetail';
import { SetupScreen } from './components/SetupScreen';
import { UnlockScreen } from './components/UnlockScreen';
import { SaveSnipDialog } from './components/SaveSnipDialog';

type Gate = 'loading' | 'setup' | 'unlock' | 'ready';

type View =
  | { type: 'tree' }
  | { type: 'node'; treeId: TreeId; nodeId: NodeId };

export function App() {
  const [gate, setGate] = useState<Gate>('loading');
  const [view, setView] = useState<View>({ type: 'tree' });
  const [captureData, setCaptureData] = useState<CaptureReadyData | null>(null);

  useEffect(() => {
    sendMessage('IDENTITY_STATUS', {}).then((status) => {
      if (!status.isSetUp) setGate('setup');
      else if (!status.isUnlocked) setGate('unlock');
      else setGate('ready');
    }).catch(() => {
      setGate('setup');
    });
  }, []);

  // Listen for CAPTURE_READY from background
  useEffect(() => {
    function onMessage(message: { type: string; data?: CaptureReadyData }) {
      if (message.type === 'CAPTURE_READY' && message.data) {
        setCaptureData(message.data);
      }
    }

    browser.runtime.onMessage.addListener(onMessage);
    return () => {
      browser.runtime.onMessage.removeListener(onMessage);
    };
  }, []);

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
    return <SetupScreen onComplete={() => setGate('ready')} />;
  }

  if (gate === 'unlock') {
    return <UnlockScreen onUnlocked={() => setGate('ready')} />;
  }

  // SaveSnipDialog overlays on top of current view
  const saveDialog = captureData ? (
    <SaveSnipDialog
      captureResult={captureData.captureResult}
      snipData={captureData.snipData}
      onSaved={() => {
        setCaptureData(null);
        // Force tree list refresh by switching to tree view
        setView({ type: 'tree' });
      }}
      onCancel={() => setCaptureData(null)}
    />
  ) : null;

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
      </div>
    );
  }

  return (
    <div style="height: 100%; display: flex; flex-direction: column;">
      <TreeList
        onSelectNode={(treeId, nodeId) =>
          setView({ type: 'node', treeId, nodeId })
        }
      />
      {saveDialog}
    </div>
  );
}
