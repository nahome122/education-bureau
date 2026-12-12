const test = require('node:test');
const assert = require('node:assert/strict');
const { Client } = require('pg');
const { getPoolConnectionString, getPoolConnectionConfig } =
  require('../src/config/postgresConnectionString');

const stagingHost = 'aws-1-eu-west-1.pooler.supabase.com';
const validUrl = `postgresql://staging_user:fake-test-password@${stagingHost}:6543/postgres`;
const genericError = /Invalid PostgreSQL connection configuration/;

test('accepts a valid staging PostgreSQL URI', () => {
  assert.equal(getPoolConnectionString(validUrl, 'preview'), validUrl);
});

test('rejects a URI with a different staging hostname', () => {
  assert.throws(
    () => getPoolConnectionString(
      'postgresql://staging_user:fake-test-password@base:6543/postgres',
      'preview'
    ),
    genericError
  );
});

test('rejects a URI whose PostgreSQL host parameter overrides its URL hostname', () => {
  assert.throws(
    () => getPoolConnectionString(
      `postgresql://staging_user:fake-test-password@${stagingHost}:6543/postgres?host=base`,
      'preview'
    ),
    genericError
  );
});

test('Preview host validation remains enabled when Vercel environment is absent or invalid', () => {
  const invalidUrl =
    'postgresql://staging_user:fake-test-password@base:6543/postgres';

  assert.throws(
    () => getPoolConnectionString(invalidUrl, undefined, true),
    genericError
  );
  assert.throws(
    () => getPoolConnectionString(invalidUrl, 'unexpected', true),
    genericError
  );
});

test('rejects missing credentials', () => {
  assert.throws(
    () => getPoolConnectionString(
      `postgresql://${stagingHost}:6543/postgres`,
      'preview'
    ),
    genericError
  );
});

test('rejects an obvious placeholder password', () => {
  assert.throws(
    () => getPoolConnectionString(
      `postgresql://staging_user:%5BYOUR-DATABASE-PASSWORD%5D@${stagingHost}:6543/postgres`,
      'preview'
    ),
    genericError
  );
});

test('rejects a placeholder password supplied through PostgreSQL URI parameters', () => {
  assert.throws(
    () => getPoolConnectionString(
      `postgresql://staging_user:fake-test-password@${stagingHost}:6543/postgres?password=%5BYOUR-DATABASE-PASSWORD%5D`,
      'preview'
    ),
    genericError
  );
});

test('rejects non-PostgreSQL URI schemes', () => {
  assert.throws(
    () => getPoolConnectionString(
      `mysql://staging_user:fake-test-password@${stagingHost}:6543/postgres`,
      'preview'
    ),
    genericError
  );
});

test('preserves non-Preview connection strings without applying Preview validation', () => {
  const existingUrl =
    'postgresql://db_user:fake-test-password@db.example.test:5432/education?host=override.example.test';

  assert.equal(getPoolConnectionString(existingUrl, 'production'), existingUrl);
  assert.equal(getPoolConnectionString(existingUrl, 'development'), existingUrl);
  assert.equal(getPoolConnectionString(existingUrl, undefined), existingUrl);
});

test('Preview pool TLS options override SSL modes from the connection URI', () => {
  const ssl = { ca: 'test-root-certificate', rejectUnauthorized: true };
  const poolConfig = getPoolConnectionConfig(
    `${validUrl}?sslmode=disable`,
    'preview',
    ssl
  );

  assert.equal(poolConfig.host, stagingHost);
  assert.equal(poolConfig.ssl, ssl);
  assert.equal(poolConfig.connectionString, undefined);
});

test('Production pool TLS options override SSL modes from the connection URI', () => {
  const productionHost = 'db.example.test';
  const productionUrl = `postgresql://prod_user:fake-prod-password@${productionHost}:6543/postgres`;
  const sslWithCert = { ca: 'prod-root-certificate', rejectUnauthorized: true };

  for (const sslMode of ['disable', 'no-verify', 'require']) {
    const poolConfig = getPoolConnectionConfig(
      `${productionUrl}?sslmode=${sslMode}&pgbouncer=true`,
      'production',
      sslWithCert,
      true
    );

    assert.equal(poolConfig.host, productionHost);
    assert.equal(poolConfig.pgbouncer, 'true');
    assert.equal(poolConfig.ssl, sslWithCert);
    assert.equal(poolConfig.connectionString, undefined);

    const client = new Client(poolConfig);
    assert.deepEqual(client.connectionParameters.ssl, sslWithCert);
  }

  const defaultTlsConfig = getPoolConnectionConfig(
    `${productionUrl}?sslmode=disable`,
    'production',
    true,
    true
  );
  assert.equal(defaultTlsConfig.ssl, true);
  assert.equal(new Client(defaultTlsConfig).connectionParameters.ssl, true);
});

test('handles quoted/trimmed URIs, encoded passwords, and rejects malformed URIs without leaking secrets', () => {
  const ssl = { ca: 'prod-root-certificate', rejectUnauthorized: true };
  const quotedWithEncodedPw = '  "postgresql://postgres.itqaukmshfcafrunpbjl:p%40ss%23word%2F1%3F@aws-1-eu-west-1.pooler.supabase.com:6543/postgres"  \n';
  const parsed = getPoolConnectionConfig(quotedWithEncodedPw, 'production', ssl, true);
  assert.equal(parsed.host, 'aws-1-eu-west-1.pooler.supabase.com');
  assert.equal(parsed.password, 'p@ss#word/1?');
  assert.equal(parsed.ssl, ssl);

  const secretToken = 'UNENCODED_SECRET_VALUE';
  assert.throws(
    () => getPoolConnectionConfig(
      `postgresql://postgres.proj:${secretToken}@bad host:6543/postgres`,
      'production',
      ssl,
      true
    ),
    (err) => err instanceof Error &&
      err.message === 'Invalid PostgreSQL connection configuration.' &&
      !err.message.includes(secretToken)
  );
});
