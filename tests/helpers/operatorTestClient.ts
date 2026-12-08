import { randomBytes } from 'node:crypto';
import type { Express } from 'express';
import request from 'supertest';

export const testOperatorPassword = randomBytes(24).toString('base64url');

export async function createAuthenticatedOperator(app: Express) {
  const agent = request.agent(app);
  const response = await agent
    .post('/api/operator/login')
    .send({ password: testOperatorPassword });

  if (response.status !== 200 || typeof response.body.csrfToken !== 'string') {
    throw new Error('Unable to create authenticated operator test session.');
  }

  return {
    agent,
    csrfToken: response.body.csrfToken,
    post(path: string) {
      return agent.post(path).set('X-CSRF-Token', response.body.csrfToken);
    },
  };
}
