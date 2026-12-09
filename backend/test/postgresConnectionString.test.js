const test = require('node:test');
const assert = require('node:assert/strict');
const { getPoolConnectionString } =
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
