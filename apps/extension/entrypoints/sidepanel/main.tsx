import { render } from 'preact';
import './styles.css';
import { App } from './App';
import { MessagingCtx } from '@kt/ui';
import type { SendMessageFn, PlatformEvents, MessageListener } from '@kt/ui';
import { sendMessage as extensionSendMessage } from '../../lib/messages';

// Extension-specific sendMessage: delegates to browser.runtime.sendMessage
const sendMessage: SendMessageFn = extensionSendMessage as unknown as SendMessageFn;

// Extension-specific platform events: wraps browser.runtime.onMessage
const events: PlatformEvents = {
  addMessageListener(fn: MessageListener) {
    browser.runtime.onMessage.addListener(fn);
  },
  removeMessageListener(fn: MessageListener) {
    browser.runtime.onMessage.removeListener(fn);
  },
  // Fire a notification to all listeners in the extension (including this context)
  fireMessage(message: { type: string; data?: unknown }) {
    browser.runtime.sendMessage(message).catch(() => {});
  },
};

render(
  <MessagingCtx.Provider value={{ sendMessage, events }}>
    <App />
  </MessagingCtx.Provider>,
  document.getElementById('app')!,
);
