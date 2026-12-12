import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import config from './config.js';
import { query } from './db.js';
import quoteRoutes from './routes/quote.js';
import authRoutes from './routes/auth.js';
import clientRoutes from './routes/client.js';
import webhookRoutes from './routes/webhooks.js';
import adminRoutes from './routes/admin/index.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');

  app.use(helmet());
  app.use(
    cors({
      origin: config.corsOrigins,
      credentials: true, // the dashboard sends the session cookie
    })
  );

  // Webhooks need the raw body, so they're mounted before the JSON parser.
  app.use('/api/webhooks', webhookRoutes);

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/api/health', async (req, res) => {
    await query('SELECT 1');
    res.json({ ok: true });
  });

  app.use('/api/quote', quoteRoutes);
  app.use('/api/auth', authRoutes);
  app.use('/api/client', clientRoutes);
  app.use('/api/admin', adminRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
