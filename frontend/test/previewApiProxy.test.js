import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpstreamApiUrl,
  proxyPreviewApiRequest,
  resolvePreviewBackendOrigin,
} from '../api/_proxy.js';

const validBackendOrigin =
  'https://wachale-woreda-backe-git-a9917e-tsegayeeshetu490-beeps-projects.vercel.app';

const createMockRes = () => {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: null,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    end(chunk) {
      this.body = chunk ? chunk.toString('utf8') : '';
      return this;
    },
  };
};

test('resolvePreviewBackendOrigin only accepts the authorized HTTPS Preview backend host', () => {
  assert.equal(resolvePreviewBackendOrigin(`${validBackendOrigin}/`), validBackendOrigin);
  assert.throws(() => resolvePreviewBackendOrigin('http://wachale-woreda-backe-git-a9917e-tsegayeeshetu490-beeps-projects.vercel.app'));
  assert.throws(() => resolvePreviewBackendOrigin('https://evil.example.com'));
  assert.throws(() => resolvePreviewBackendOrigin(`${validBackendOrigin}/extra`));
});

test('buildUpstreamApiUrl strips Vercel catch-all parameter and preserves query strings', () => {
  assert.equal(
    buildUpstreamApiUrl('/api/auth/login?...path=auth%2Flogin&remember=true', validBackendOrigin),
    `${validBackendOrigin}/api/auth/login?remember=true`
  );
  assert.throws(() => buildUpstreamApiUrl('/not-api/secret', validBackendOrigin));
});

test('proxyPreviewApiRequest fails closed outside Preview deployments', async () => {
  const res = createMockRes();
  await proxyPreviewApiRequest(
    { method: 'GET', url: '/api/health', headers: {} },
    res,
    {
      VERCEL_ENV: 'production',
      BACKEND_PREVIEW_URL: validBackendOrigin,
      BACKEND_PROTECTION_BYPASS_SECRET: 'secret-value',
    }
  );
  assert.equal(res.statusCode, 404);
  assert.equal(JSON.parse(res.body).success, false);
});

test('proxyPreviewApiRequest forwards Preview requests with server-side bypass secret', async () => {
  let capturedUrl;
  let capturedInit;
  const mockFetch = async (url, init) => {
    capturedUrl = url;
    capturedInit = init;
    return new Response(JSON.stringify({ success: false, message: 'Invalid username or password.' }), {
      status: 401,
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });
  };

  const res = createMockRes();
  await proxyPreviewApiRequest(
    {
      method: 'POST',
      url: '/api/auth/login?...path=auth%2Flogin',
      headers: {
        'content-type': 'application/json',
        cookie: 'session=should-not-forward',
      },
      body: { username: 'probe', password: 'wrong' },
      readableEnded: true,
    },
    res,
    {
      VERCEL_ENV: 'preview',
      BACKEND_PREVIEW_URL: validBackendOrigin,
      BACKEND_PROTECTION_BYPASS_SECRET: 'test-bypass-secret',
    },
    mockFetch
  );

  assert.equal(capturedUrl, `${validBackendOrigin}/api/auth/login`);
  assert.equal(capturedInit.method, 'POST');
  assert.equal(capturedInit.headers.get('x-vercel-protection-bypass'), 'test-bypass-secret');
  assert.equal(capturedInit.headers.get('cookie'), null);
  assert.equal(res.statusCode, 401);
  assert.deepEqual(JSON.parse(res.body), {
    success: false,
    message: 'Invalid username or password.',
  });
});

test('proxyPreviewApiRequest blocks upstream SSO redirects without leaking redirect location', async () => {
  const mockFetch = async () => new Response('Redirecting', {
    status: 302,
    headers: { location: 'https://vercel.com/sso-api' },
  });

  const res = createMockRes();
  await proxyPreviewApiRequest(
    { method: 'GET', url: '/api/health', headers: {}, readableEnded: true },
    res,
    {
      VERCEL_ENV: 'preview',
      BACKEND_PREVIEW_URL: validBackendOrigin,
      BACKEND_PROTECTION_BYPASS_SECRET: 'wrong-secret',
    },
    mockFetch
  );

  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).success, false);
});

test('proxyPreviewApiRequest returns 400 if runtime body parser rejects malformed input', async () => {
  const res = createMockRes();
  const req = {
    method: 'POST',
    url: '/api/auth/login',
    headers: { 'content-type': 'application/json' },
    readableEnded: true,
    get body() {
      throw new Error('Invalid JSON');
    },
  };

  await proxyPreviewApiRequest(
    req,
    res,
    {
      VERCEL_ENV: 'preview',
      BACKEND_PREVIEW_URL: validBackendOrigin,
      BACKEND_PROTECTION_BYPASS_SECRET: 'test-bypass-secret',
    }
  );

  assert.equal(res.statusCode, 400);
  assert.equal(JSON.parse(res.body).success, false);
});
