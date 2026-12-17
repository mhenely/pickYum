// Patches express.Router to forward async handler rejections to error middleware.
// Must be imported before any route definitions.
import 'express-async-errors';
// Sentry must initialize before route handlers register so its instrumentation
// can wrap the express layer. Safe to call when SENTRY_DSN is unset (no-op).
import { initSentry, Sentry } from './lib/sentry';
initSentry();

import express, { NextFunction, Request, Response } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import passport from 'passport';
import pinoHttp from 'pino-http';

import { logger } from './lib/logger';
import authRoutes from './routes/auth';
import restaurantRoutes from './routes/restaurants';
import userRoutes from './routes/users';
import placesRoutes from './routes/places';
import placesV2Routes from './routes/placesV2';
import sessionsRoutes from './routes/sessions';
import socialRoutes from './routes/social';
import groupRoutes from './routes/groups';
import tripRoutes from './routes/trips';
import healthRoutes from './routes/health';
import flagsRoutes from './routes/flags';
import notificationsRoutes from './routes/notifications';
import adminRoutes from './routes/admin';
import { trustProxyHops } from './lib/trustProxy';

export function createApp() {
  const app = express();
  app.set('trust proxy', trustProxyHops());

  // Per-request structured logger; auto-correlates logs by request id.
  // Stays quiet on the SSE stream (otherwise every keepalive logs).
  app.use(pinoHttp({
    logger,
    autoLogging: { ignore: (req) => req.url?.endsWith('/stream') ?? false },
    customLogLevel: (_req, res, err) => {
      if (err || res.statusCode >= 500) return 'error';
      if (res.statusCode >= 400) return 'warn';
      return 'info';
    },
  }));

  app.use(helmet());
  app.use(compression({
    filter: (req, res) => req.path.endsWith('/stream') ? false : compression.filter(req, res),
  }));
  // CLIENT_URL falls back to localhost only outside production. In production the
  // env check in index.ts has already failed if it's missing — but defend in depth.
  const clientUrl = process.env.CLIENT_URL?.trim();
  if (process.env.NODE_ENV === 'production' && !clientUrl) {
    throw new Error('CLIENT_URL must be set in production');
  }
  app.use(cors({
    origin: clientUrl || 'http://localhost:5173',
    credentials: true,
  }));
  // 32KB upper bound — the largest legitimate payload is a session create with
  // 50 candidate IDs + restaurant snapshots, which weighs in around 5KB. 32KB
  // gives generous headroom while making it expensive for an attacker to push
  // megabytes of garbage at the JSON parser before any route validation runs.
  // Avatar uploads send a base64 data URL that can run ~133KB encoded for a
  // 100KB image — over the 32KB cap that the rest of the API uses. Register
  // the avatar-specific parser BEFORE the global one so it sets `req.body`
  // first; express.json() short-circuits when the body is already parsed,
  // so the global cap stays in force for every other endpoint.
  app.use('/api/users/me/avatar', express.json({ limit: '200kb' }));
  app.use(express.json({ limit: '32kb' }));
  app.use(cookieParser());
  app.use(passport.initialize());

  app.use('/api/auth', authRoutes);
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/users', userRoutes);
  app.use('/api/places', placesRoutes);
  // Open-data (Overture) POC. Own prefix — sharing /api/places would
  // run BOTH routers' middleware on fall-through (v1's 20-per-5-min
  // limiter would count every v2 request against v1's budget, and
  // vice versa). See routes/placesV2.ts.
  app.use('/api/places-v2', placesV2Routes);
  app.use('/api/sessions', sessionsRoutes);
  app.use('/api/social', socialRoutes);
  app.use('/api/groups', groupRoutes);
  app.use('/api/trips', tripRoutes);
  app.use('/api/health', healthRoutes);
  app.use('/api/flags',  flagsRoutes);
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/admin', adminRoutes);

  // E2E test hooks — mounted ONLY when the env gate is set. Provides
  // destructive endpoints (reset / unlock test users) that have no
  // business existing in production. The route file itself also gates
  // every operation on `*@pickyum.test` email suffix as a defense in
  // depth, but the mount gate is the load-bearing protection.
  // See server/src/routes/__testHooks.ts.
  if (process.env.E2E_TEST_HOOKS === 'true') {
    const testHooks = require('./routes/__testHooks').default;
    app.use('/api/__test', testHooks);
    logger.warn('E2E_TEST_HOOKS=true — destructive test endpoints mounted at /api/__test');
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: any, req: Request, res: Response, _next: NextFunction) => {
    if (err?.code === 'P2003') {
      res.status(422).json({ error: 'Referenced record does not exist' });
      return;
    }
    // Capture to Sentry (no-op when DSN unset) and log structured error.
    Sentry.captureException(err, { extra: { method: req.method, path: req.path } });
    logger.error({ err, method: req.method, path: req.path }, 'unhandled server error');
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
