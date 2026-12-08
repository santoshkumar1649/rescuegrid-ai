import express, { type Express } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { agentsRouter } from './routes/agents.js';
import { dashboardRouter } from './routes/dashboard.js';
import { servicesRouter } from './routes/services.js';
import { simulationRouter } from './routes/simulation.js';

export function createApp(): Express {
  const app = express();

  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          ...helmet.contentSecurityPolicy.getDefaultDirectives(),
          'script-src': ["'self'", 'https://maps.googleapis.com'],
          'img-src': [
            "'self'",
            'data:',
            'https://maps.gstatic.com',
            'https://maps.googleapis.com',
            'https://*.googleusercontent.com',
          ],
          'connect-src': ["'self'", 'https://maps.googleapis.com'],
        },
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  const mutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 120,
    skipInTest: true,
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      environment: config.nodeEnv,
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/agents/run', mutationLimiter);
  app.use('/api/agents/briefing', mutationLimiter);
  app.use('/api/simulation', mutationLimiter);

  app.use('/api', dashboardRouter);
  app.use('/api', agentsRouter);
  app.use('/api', servicesRouter);
  app.use('/api/simulation', simulationRouter);
  app.use('/api', notFoundHandler);

  if (config.isProduction) {
    const clientDistPath = path.resolve(import.meta.dirname, '..', 'client');
    if (fs.existsSync(clientDistPath)) {
      app.use(express.static(clientDistPath));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(clientDistPath, 'index.html'));
      });
    }
  }

  app.use(errorHandler);

  return app;
}
