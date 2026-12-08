import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, RequestHandler, Response } from 'express';
import { z } from 'zod';

const sessionDurationMs = 4 * 60 * 60 * 1000;
const maxSessionCount = 10_000;

const loginRequestSchema = z
  .object({
    password: z.string().min(1).max(256),
  })
  .strict();

interface OperatorSession {
  csrfToken: string;
  expiresAt: number;
}

interface OperatorAuthOptions {
  password: string | undefined;
  secureCookies: boolean;
  now?: () => number;
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

function equalSecret(left: string, right: string): boolean {
  return timingSafeEqual(digest(left), digest(right));
}

function readSessionId(request: Request, sessionCookieName: string): string | undefined {
  const cookiePrefix = `${sessionCookieName}=`;
  const cookie = request.headers.cookie
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(cookiePrefix));

  return cookie?.slice(cookiePrefix.length);
}

export interface OperatorAuthHandlers {
  login: RequestHandler;
  sessionStatus: RequestHandler;
  protectMutation: RequestHandler;
  logout: RequestHandler;
}

export function createOperatorAuth(options: OperatorAuthOptions): OperatorAuthHandlers {
  const sessions = new Map<string, OperatorSession>();
  const now = options.now ?? Date.now;
  const sessionCookieName = options.secureCookies
    ? '__Host-rescuegrid_operator'
    : 'rescuegrid_operator';

  function getSession(request: Request): { id: string; session: OperatorSession } | undefined {
    const id = readSessionId(request, sessionCookieName);
    if (!id) return undefined;

    const session = sessions.get(id);
    if (!session) return undefined;
    if (session.expiresAt <= now()) {
      sessions.delete(id);
      return undefined;
    }

    return { id, session };
  }

  function removeExpiredSessions(): void {
    const timestamp = now();
    for (const [id, session] of sessions) {
      if (session.expiresAt <= timestamp) sessions.delete(id);
    }
  }

  function clearSessionCookie(response: Response): void {
    response.clearCookie(sessionCookieName, {
      httpOnly: true,
      secure: options.secureCookies,
      sameSite: 'strict',
      path: '/',
    });
    response.setHeader('Cache-Control', 'no-store');
  }

  const login: RequestHandler = (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const parsed = loginRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      response.status(400).json({ error: 'Invalid login request.' });
      return;
    }

    if (!options.password) {
      response.status(503).json({
        error: 'Operator login is unavailable. Configure OPERATOR_PASSWORD on the server.',
      });
      return;
    }

    if (!equalSecret(parsed.data.password, options.password)) {
      response.status(401).json({ error: 'Invalid operator credentials.' });
      return;
    }

    const previousSession = getSession(request);
    if (previousSession) sessions.delete(previousSession.id);
    removeExpiredSessions();
    if (sessions.size >= maxSessionCount) {
      response.status(503).json({ error: 'Operator sessions are temporarily unavailable.' });
      return;
    }

    const id = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(32).toString('base64url');
    const expiresAt = now() + sessionDurationMs;
    sessions.set(id, { csrfToken, expiresAt });
    response.cookie(sessionCookieName, id, {
      httpOnly: true,
      secure: options.secureCookies,
      sameSite: 'strict',
      path: '/',
      maxAge: sessionDurationMs,
    });
    response.status(200).json({ authenticated: true, csrfToken, expiresAt });
  };

  const sessionStatus: RequestHandler = (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    const current = getSession(request);
    if (!current) {
      response.status(200).json({ authenticated: false });
      return;
    }

    response.status(200).json({
      authenticated: true,
      csrfToken: current.session.csrfToken,
      expiresAt: current.session.expiresAt,
    });
  };

  const protectMutation: RequestHandler = (request, response, next) => {
    const current = getSession(request);
    if (!current) {
      response.status(401).json({ error: 'Operator authentication required.' });
      return;
    }

    const origin = request.get('origin');
    const expectedOrigin = `${request.protocol}://${request.get('host')}`;
    if (
      (origin && origin !== expectedOrigin) ||
      request.get('sec-fetch-site') === 'cross-site'
    ) {
      response.status(403).json({ error: 'Cross-origin mutation requests are not allowed.' });
      return;
    }

    const csrfToken = request.get('x-csrf-token');
    if (!csrfToken || !equalSecret(csrfToken, current.session.csrfToken)) {
      response.status(403).json({ error: 'Invalid CSRF token.' });
      return;
    }

    next();
  };

  const logout: RequestHandler = (request, response) => {
    const current = getSession(request);
    if (current) sessions.delete(current.id);
    clearSessionCookie(response);
    response.status(200).json({ authenticated: false });
  };

  return { login, sessionStatus, protectMutation, logout };
}
