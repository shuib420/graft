// @kt/ui — Shared Preact components for Knowledge Tree

// Messaging abstraction
export {
  MessagingCtx,
  useSendMessage,
  usePlatformEvents,
} from './messaging';

export type {
  SendMessageFn,
  MessageListener,
  PlatformEvents,
  MessagingContext,
  MessageType,
  MessageMap,
  SeedingInfo,
  ResolveResult,
  CaptureContext,
  CaptureResult,
  CaptureReadyData,
  DebugLogEntry,
  DebugMessageEntry,
  DebugCollectResponse,
} from './messaging';

export { POLL_INTERVAL_MS } from './messaging';

// Components
export { TreeList } from './components/TreeList';
export { NodeDetail } from './components/NodeDetail';
export { SaveSnipDialog } from './components/SaveSnipDialog';
export { SetupScreen } from './components/SetupScreen';
export { UnlockScreen } from './components/UnlockScreen';
export { CreateTreeDialog } from './components/CreateTreeDialog';
export { FollowSection } from './components/FollowSection';
export { FollowDialog } from './components/FollowDialog';
export { CachedTreeView } from './components/CachedTreeView';
export { SeedStatus } from './components/SeedStatus';
export { GraftDialog } from './components/GraftDialog';
export { DebugPanel } from './components/DebugPanel';
export { AddContentSheet } from './components/AddContentSheet';
