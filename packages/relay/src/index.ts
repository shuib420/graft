// Entry point for the DHT relay server.

import { DHTRelay } from './relay.js';

const wsPort = parseInt(process.env.RELAY_PORT || '8767', 10);
const dhtPort = parseInt(process.env.DHT_PORT || '20000', 10);

console.log(`[relay] Starting DHT relay...`);
console.log(`[relay]   WebSocket port: ${wsPort}`);
console.log(`[relay]   DHT port: ${dhtPort}`);

const relay = new DHTRelay({ wsPort, dhtPort });

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('[relay] Shutting down...');
  await relay.destroy();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  console.log('[relay] Shutting down...');
  await relay.destroy();
  process.exit(0);
});
