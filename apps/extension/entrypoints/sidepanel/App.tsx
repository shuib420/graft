import { h } from 'preact';
import { useState } from 'preact/hooks';
import type { TreeId, NodeId } from '@kt/core';
import { TreeList } from './components/TreeList';
import { TreeBrowser } from './components/TreeBrowser';
import { NodeDetail } from './components/NodeDetail';

type View =
  | { type: 'trees' }
  | { type: 'tree'; treeId: TreeId }
  | { type: 'node'; treeId: TreeId; nodeId: NodeId };

export function App() {
  const [view, setView] = useState<View>({ type: 'trees' });

  switch (view.type) {
    case 'trees':
      return (
        <TreeList
          onSelectTree={(treeId) => setView({ type: 'tree', treeId })}
        />
      );
    case 'tree':
      return (
        <TreeBrowser
          treeId={view.treeId}
          onBack={() => setView({ type: 'trees' })}
          onSelectNode={(nodeId) =>
            setView({ type: 'node', treeId: view.treeId, nodeId })
          }
        />
      );
    case 'node':
      return (
        <NodeDetail
          treeId={view.treeId}
          nodeId={view.nodeId}
          onBack={() => setView({ type: 'tree', treeId: view.treeId })}
        />
      );
  }
}
