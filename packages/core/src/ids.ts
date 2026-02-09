import { nanoid } from 'nanoid';
import type { TreeId, NodeId } from './types.js';

export function generateTreeId(): TreeId {
  return nanoid(12);
}

export function generateNodeId(): NodeId {
  return nanoid(16);
}

export function generateLinkId(): string {
  return nanoid(16);
}
