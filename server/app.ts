import express, { type Express } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createOperatorAuth } from './middleware/operatorAuth.js';
import { createRateLimiter } from './middleware/rateLimit.js';
import { agentsRouter } from './routes/agents.js';
import { dashboardRouter } from './routes/dashboard.js';
import { servicesRouter } from './routes/services.js';
import { simulationRouter } from './routes/simulation.js';

interface AppOptions {
  operatorPassword?: string;
  secureCookies?: boolean;
  skipRateLimitsInTest?: boolean;
  operatorSessionClock?: () => number;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();
  const operatorAuth = createOperatorAuth({
    password: options.operatorPassword ?? config.operatorPassword,
    secureCookies: options.secureCookies ?? config.isProduction,
    now: options.operatorSessionClock,
  });
  const skipRateLimitsInTest = options.skipRateLimitsInTest ?? true;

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

  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60_000,
    maxRequests: 5,
    skipInTest: skipRateLimitsInTest,
  });
  const mutationLimiter = createRateLimiter({
    windowMs: 60_000,
    maxRequests: 30,
    skipInTest: skipRateLimitsInTest,
  });

  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      status: 'ok',
      environment: config.nodeEnv,
      timestamp: new Date().toISOString(),
    });
  });

  app.post('/api/operator/login', loginLimiter, operatorAuth.login);
  app.get('/api/operator/session', operatorAuth.sessionStatus);
  app.post(
    '/api/operator/logout',
    mutationLimiter,
    operatorAuth.protectMutation,
    operatorAuth.logout,
  );
  app.use('/api', (req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      next();
      return;
    }

    mutationLimiter(req, res, () => operatorAuth.protectMutation(req, res, next));
  });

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
