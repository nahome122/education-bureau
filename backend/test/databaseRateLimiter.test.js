const test = require('node:test');
const assert = require('node:assert/strict');
const createDatabaseRateLimiter = require('../src/middleware/databaseRateLimiter');
const { toPostgresSql } = require('../src/config/postgresSql');

const makeResponse = () => ({
  headers: {},
  statusCode: null,
  body: null,
  set(name, value) {
    this.headers[name] = value;
    return this;
  },
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(body) {
    this.body = body;
    return this;
  },
});

test('database rate limiter hashes keys and blocks over-limit requests', async () => {
  const queries = [];
  const pool = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.startsWith('DELETE')) return [{ affectedRows: 0 }, []];
      return [[{
        bucket_key: params[0],
        hit_count: 6,
        expires_at: new Date(Date.now() + 60_000),
        max_hits: 5,
      }], []];
    },
  };
  const limiter = createDatabaseRateLimiter(pool, 'test-secret', {
    production: true,
    windowMs: 900_000,
    buckets: (_req, ip) => [{ key: `login:${ip}:teacher@example.test`, limit: 5 }],
  });
  const req = { ip: '192.0.2.10' };
  const res = makeResponse();
  let continued = false;

  await limiter(req, res, () => { continued = true; });

  assert.equal(continued, false);
  assert.equal(res.statusCode, 429);
  assert.equal(res.headers['Cache-Control'], 'no-store');
  assert.equal(queries[1].params[0].length, 64);
  assert.notEqual(queries[1].params[0], 'login:192.0.2.10:teacher@example.test');
  const postgresQuery = toPostgresSql(queries[1].sql);
  assert.match(postgresQuery, /ON CONFLICT \(bucket_key\) DO UPDATE/);
  assert.equal((postgresQuery.match(/\$\d+/g) || []).length, 3);
});

test('database rate limiter fails closed when shared storage is unavailable', async () => {
  const limiter = createDatabaseRateLimiter({
    query: async () => { throw new Error('database unavailable'); },
  }, 'test-secret', {
    production: true,
    windowMs: 900_000,
    buckets: () => [{ key: 'login:test', limit: 5 }],
  });
  const res = makeResponse();
  let continued = false;
  const originalError = console.error;
  console.error = () => {};

  try {
    await limiter({ ip: '192.0.2.10' }, res, () => { continued = true; });
  } finally {
    console.error = originalError;
  }

  assert.equal(continued, false);
  assert.equal(res.statusCode, 503);
});
