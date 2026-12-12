import config, { assertConfig } from './config.js';
import { createApp } from './app.js';
import { pool } from './db.js';

assertConfig();

const server = createApp().listen(config.port, () => {
  console.log(`imagic-backend listening on port ${config.port}`);
});

function shutdown() {
  server.close(() => pool.end().then(() => process.exit(0)));
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
