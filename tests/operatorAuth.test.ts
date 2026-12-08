import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../server/app.js';
import { environmentSchema } from '../server/config.js';
import {
  createAuthenticatedOperator,
  testOperatorPassword,
} from './helpers/operatorTestClient.js';

describe('Operator authentication and CSRF protection', () => {
  const app = createApp({ operatorPassword: testOperatorPassword });

  beforeEach(async () => {
    const operator = await createAuthenticatedOperator(app);
    await operator.post('/api/simulation/reset');
  });

  it('keeps read-only dashboard endpoints public and rejects every mutation without a session', async () => {
    const dashboard = await request(app).get('/api/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.emergencies).toHaveLength(3);

    const mutationPaths = [
      '/api/agents/run',
      '/api/agents/briefing',
      '/api/relief-plans/nonexistent/approve',
      '/api/relief-plans/nonexistent/reject',
      '/api/simulation/reset',
      '/api/simulation/roads/block',
      '/api/simulation/vehicles/disable',
      '/api/simulation/suppliers/deplete',
      '/api/simulation/emergencies/escalate',
      '/api/simulation/emergencies',
    ];

    for (const path of mutationPaths) {
      const response = await request(app).post(path).send({});
      expect(response.status, path).toBe(401);
      expect(response.body.error).toBe('Operator authentication required.');
    }

    const afterRequests = await request(app).get('/api/dashboard');
    expect(afterRequests.body.emergencies).toHaveLength(3);
  });

  it('validates credentials and issues an HttpOnly SameSite session cookie', async () => {
    const agent = request.agent(app);
    const invalid = await agent
      .post('/api/operator/login')
      .send({ password: 'wrong-password', extra: 'unexpected' });
    expect(invalid.status).toBe(400);

    const rejected = await agent
      .post('/api/operator/login')
      .send({ password: 'not-the-operator-password' });
    expect(rejected.status).toBe(401);
    expect(JSON.stringify(rejected.body)).not.toContain(testOperatorPassword);

    const login = await agent
      .post('/api/operator/login')
      .send({ password: testOperatorPassword });
    expect(login.status).toBe(200);
    expect(login.body.authenticated).toBe(true);
    expect(login.body.csrfToken).toEqual(expect.any(String));
    expect(JSON.stringify(login.body)).not.toContain(testOperatorPassword);

    const setCookie = login.headers['set-cookie']?.[0] ?? '';
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).not.toMatch(/Secure/i);

    const sessionStatus = await agent.get('/api/operator/session');
    expect(sessionStatus.body).toMatchObject({
      authenticated: true,
      csrfToken: login.body.csrfToken,
    });

    const run = await agent
      .post('/api/agents/run')
      .set('X-CSRF-Token', login.body.csrfToken);
    expect(run.status).toBe(200);
    expect(run.body.proposedPlans.length).toBeGreaterThan(0);
  });

  it('fails closed when no operator password is configured', async () => {
    const unconfiguredApp = createApp({ operatorPassword: '' });
    const response = await request(unconfiguredApp)
      .post('/api/operator/login')
      .send({ password: 'any-password' });

    expect(response.status).toBe(503);
    expect(response.body.error).toContain('Configure OPERATOR_PASSWORD');
    expect(JSON.stringify(response.body)).not.toContain('any-password');
  });

  it('requires a valid per-session CSRF token for mutations', async () => {
    const operator = await createAuthenticatedOperator(app);

    const crossOrigin = await operator.agent
      .post('/api/simulation/reset')
      .set('Origin', 'https://attacker.example')
      .set('X-CSRF-Token', operator.csrfToken);
    expect(crossOrigin.status).toBe(403);
    expect(crossOrigin.body.error).toBe('Cross-origin mutation requests are not allowed.');

    const missingToken = await operator.agent.post('/api/simulation/reset');
    expect(missingToken.status).toBe(403);
    expect(missingToken.body.error).toBe('Invalid CSRF token.');

    const invalidToken = await operator.agent
      .post('/api/simulation/reset')
      .set('X-CSRF-Token', 'invalid-token');
    expect(invalidToken.status).toBe(403);

    const validMutation = await operator.post('/api/simulation/reset');
    expect(validMutation.status).toBe(200);
  });

  it('rejects invalid cookies and invalidates the session on logout', async () => {
    const invalidSession = await request(app)
      .post('/api/simulation/reset')
      .set('Cookie', 'rescuegrid_operator=not-a-session')
      .set('X-CSRF-Token', 'some-token')
      .send({});
    expect(invalidSession.status).toBe(401);

    const operator = await createAuthenticatedOperator(app);
    const logout = await operator.post('/api/operator/logout');
    expect(logout.status).toBe(200);
    expect(logout.body.authenticated).toBe(false);
    expect((await operator.agent.get('/api/operator/session')).body.authenticated).toBe(false);

    const afterLogout = await operator.post('/api/simulation/reset');
    expect(afterLogout.status).toBe(401);
  });

  it('rejects expired sessions and requires a strong production operator password', async () => {
    let now = Date.now();
    const clockApp = createApp({
      operatorPassword: testOperatorPassword,
      operatorSessionClock: () => now,
    });
    const agent = request.agent(clockApp);
    const login = await agent
      .post('/api/operator/login')
      .send({ password: testOperatorPassword });
    expect(login.status).toBe(200);

    now += 4 * 60 * 60 * 1000 + 1;
    expect((await agent.get('/api/operator/session')).body.authenticated).toBe(false);
    const expiredMutation = await agent
      .post('/api/simulation/reset')
      .set('X-CSRF-Token', login.body.csrfToken);
    expect(expiredMutation.status).toBe(401);

    expect(environmentSchema.safeParse({ NODE_ENV: 'production' }).success).toBe(false);
    expect(
      environmentSchema.safeParse({
        NODE_ENV: 'production',
        OPERATOR_PASSWORD: 'short',
      }).success,
    ).toBe(false);
    expect(
      environmentSchema.safeParse({
        NODE_ENV: 'production',
        OPERATOR_PASSWORD: 'your-placeholder-password',
      }).success,
    ).toBe(false);
    expect(
      environmentSchema.safeParse({
        NODE_ENV: 'production',
        OPERATOR_PASSWORD: 'strong-demo-password-123',
      }).success,
    ).toBe(true);
    expect(
      environmentSchema.safeParse({
        NODE_ENV: 'production',
        OPERATOR_PASSWORD: 'x'.repeat(257),
      }).success,
    ).toBe(false);
  });

  it('marks production session cookies Secure', async () => {
    const secureApp = createApp({
      operatorPassword: testOperatorPassword,
      secureCookies: true,
    });
    const response = await request(secureApp)
      .post('/api/operator/login')
      .send({ password: testOperatorPassword });

    expect(response.status).toBe(200);
    expect(response.headers['set-cookie']?.[0]).toMatch(/; Secure/i);
    expect(response.headers['set-cookie']?.[0]).toMatch(/HttpOnly/i);
    expect(response.headers['set-cookie']?.[0]).toMatch(/SameSite=Strict/i);
    expect(response.headers['set-cookie']?.[0]).toMatch(/__Host-rescuegrid_operator=/i);
  });

  it('rate limits repeated authentication attempts', async () => {
    const limitedApp = createApp({
      operatorPassword: testOperatorPassword,
      skipRateLimitsInTest: false,
    });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const rejected = await request(limitedApp)
        .post('/api/operator/login')
        .send({ password: 'wrong-password' });
      expect(rejected.status).toBe(401);
    }

    const limited = await request(limitedApp)
      .post('/api/operator/login')
      .send({ password: 'wrong-password' });
    expect(limited.status).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
  });
});
