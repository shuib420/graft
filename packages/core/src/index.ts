// Types
export type {
  Timestamp,
  Address,
  TreeId,
  NodeId,
  ContentHash,
  ContentRef,
  Identity,
  EncryptionKeys,
  StoredIdentity,
  Forest,
  TreeVisibility,
  TreeMeta,
  Tree,
  MemberRole,
  SharedMember,
  NodeType,
  Node,
  ContentType,
  SnipSource,
  SnipAnchor,
  FileRole,
  SnipFile,
  SnipData,
  EntityType,
  Sentiment,
  Entity,
  SuggestedLink,
  SnipAnalysis,
  NodeRef,
  TextRange,
  CrossLink,
  // Phase 2
  TrackedTree,
  Follow,
  CachedTree,
  PublishStatus,
  PublishQueueItem,
  // Phase 3
  QueueStatus,
  LLMQueueItem,
  CorrectionRecord,
  // Phase 4
  DownloadStatus,
  DownloadQueueItem,
  // Phase 6
  SeedAttestation,
  SeedScoreEntry,
  SeedScore,
} from './types.js';

// Identity
export {
  generateIdentity,
  generateMnemonicPhrase,
  identityFromMnemonic,
  isValidMnemonic,
  deriveEncryptionKeys,
  getAddress,
  getShortAddress,
  sign,
  verify,
  bytesToHex,
  hexToBytes,
} from './identity.js';

// Crypto
export {
  secretboxEncrypt,
  secretboxDecrypt,
  boxEncrypt,
  boxDecrypt,
  generateSymmetricKey,
  randomBytes,
  canonicalize,
  encode,
  decode,
  kdf,
  concatBytes,
  signDHTValue,
  verifyDHTValue,
  deriveForestKey,
} from './crypto.js';

// IDs
export { generateTreeId, generateNodeId, generateLinkId } from './ids.js';

// Bencode
export { benEncode, benDecode } from './bencode.js';

// Resolver
export type { IResolver, DHTPutParams, DHTGetResult } from './resolver.js';
export { computeTarget } from './resolver.js';

// Storage interfaces
export type {
  IIdentityStore,
  IForestStore,
  ITreeStore,
  INodeStore,
  IBlobStore,
  ISearchStore,
  SearchResult,
  IFollowStore,
  ICacheStore,
  IPublishQueueStore,
  ILLMQueueStore,
  ICorrectionStore,
  IDownloadQueueStore,
  ISeqStore,
  ISeedStore,
  IStore,
} from './storage.js';
