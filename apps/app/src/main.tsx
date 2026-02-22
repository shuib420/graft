import { render } from 'preact';
import { MessagingCtx } from '@kt/ui';
import { sendMessage, createPlatformEvents } from './adapter';
import { App } from './App';
import '@kt/ui/styles.css';
import './styles/app.css';

const events = createPlatformEvents();

render(
  <MessagingCtx.Provider value={{ sendMessage, events }}>
    <App />
  </MessagingCtx.Provider>,
  document.getElementById('app')!,
);
