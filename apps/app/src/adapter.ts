// IPC Adapter: bridges @kt/ui messaging to Tauri invoke() / events
//
// sendMessage('MSG_TYPE', data) → invoke('msg_type', { data })
// platform events → listen('notification', ...)

import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { SendMessageFn, PlatformEvents, MessageListener } from '@kt/ui';

/**
 * Convert a message type like 'TREE_LIST' to a Tauri command like 'tree_list'.
 */
function toCommandName(messageType: string): string {
  return messageType.toLowerCase();
}

/**
 * Tauri-based sendMessage implementation.
 * Maps each MessageMap key to a Tauri invoke command.
 */
export const sendMessage: SendMessageFn = async (type: string, data: unknown) => {
  const command = toCommandName(type);
  return invoke(command, { data });
};

/**
 * Tauri-based platform events.
 * Listens for 'notification' events emitted from the Rust backend.
 */
export function createPlatformEvents(): PlatformEvents {
  const listeners = new Set<MessageListener>();
  let unlisten: (() => void) | null = null;

  // Start listening for backend notifications
  listen<{ type: string; data?: unknown }>('notification', (event) => {
    for (const fn of listeners) {
      fn(event.payload);
    }
  }).then((unlistenFn) => {
    unlisten = unlistenFn;
  });

  return {
    addMessageListener(fn: MessageListener) {
      listeners.add(fn);
    },
    removeMessageListener(fn: MessageListener) {
      listeners.delete(fn);
    },
    fireMessage(message: { type: string; data?: unknown }) {
      // Fire locally to all listeners (for intra-WebView notifications)
      for (const fn of listeners) {
        fn(message);
      }
    },
  };
}
