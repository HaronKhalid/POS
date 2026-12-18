import { createTestApp, type TestApp } from './support/test-app.js';

describe('API basics (e2e)', () => {
  let t: TestApp;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('GET /api/v1/health is public and ok', async () => {
    const res = await t.http().get('/api/v1/health').expect(200);
    expect(res.body.status).toBe('ok');
  });

  it('unknown routes return the standard error envelope', async () => {
    const res = await t
      .http()
      .get('/api/v1/does-not-exist')
      .set('x-request-id', 'test-req-1')
      .expect(404);
    expect(res.body).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: expect.any(String),
        requestId: 'test-req-1',
        details: {},
      },
    });
  });

  it('protected routes need a token (401 envelope)', async () => {
    const res = await t.http().get('/api/v1/auth/me').expect(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it('validation errors are 400 with field messages', async () => {
    const res = await t
      .http()
      .post('/api/v1/auth/register')
      .send({ email: 'not-an-email' })
      .expect(400);
    expect(res.body.error.code).toBe('BAD_REQUEST');
    expect(res.body.error.message).toContain('email');
  });
});
