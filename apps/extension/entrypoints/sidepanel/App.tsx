import { h } from 'preact';
import { useState } from 'preact/hooks';
import type { TreeId, NodeId } from '@kt/core';
import { TreeList } from './components/TreeList';
import { NodeDetail } from './components/NodeDetail';

type View =
  | { type: 'tree' }
  | { type: 'node'; treeId: TreeId; nodeId: NodeId };

export function App() {
  const [view, setView] = useState<View>({ type: 'tree' });

  if (view.type === 'node') {
    return (
      <NodeDetail
        treeId={view.treeId}
        nodeId={view.nodeId}
        onBack={() => setView({ type: 'tree' })}
      />
    );
  }

  return (
    <TreeList
      onSelectNode={(treeId, nodeId) =>
        setView({ type: 'node', treeId, nodeId })
      }
    />
  );
}
