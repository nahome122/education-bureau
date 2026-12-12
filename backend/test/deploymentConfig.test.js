const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const withEnvironment = (values, callback) => {
  const previous = new Map(
    Object.keys(values).map((key) => [key, process.env[key]])
  );
  for (const [key, value] of Object.entries(values)) {
    process.env[key] = value;
  }

  try {
    callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
};

const assertModuleFails = (modulePath, expectedMessage) => {
  const resolvedPath = require.resolve(modulePath);
  delete require.cache[resolvedPath];
  try {
    assert.throws(() => require(resolvedPath), expectedMessage);
  } finally {
    delete require.cache[resolvedPath];
  }
};

test('production requires PostgreSQL configuration instead of falling back to MySQL', () => {
  withEnvironment({
    NODE_ENV: 'production',
    SUPABASE_DB_URL: '',
    DATABASE_URL: '',
  }, () => {
    assertModuleFails(
      '../src/config/database',
      /Production requires SUPABASE_DB_URL or a PostgreSQL DATABASE_URL/
    );
  });
});

test('Preview rejects a non-staging SUPABASE_DB_URL before creating the pool', () => {
  withEnvironment({
    NODE_ENV: 'production',
    VERCEL_ENV: 'preview',
    SUPABASE_DB_URL: 'postgresql://preview_user:fake-preview-password@base:6543/postgres',
    DATABASE_URL: 'postgresql://preview_user:fake-preview-password@aws-1-eu-west-1.pooler.supabase.com:6543/postgres',
  }, () => {
    assertModuleFails(
      '../src/config/postgres',
      /Invalid PostgreSQL connection configuration/
    );
  });
});

test('production requires Supabase Storage configuration', () => {
  withEnvironment({
    NODE_ENV: 'production',
    SUPABASE_URL: '',
    SUPABASE_SERVICE_ROLE_KEY: '',
  }, () => {
    assertModuleFails(
      '../src/config/reportStorage',
      /Production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY/
    );
  });
});

test('reportStorage trims trailing newlines and whitespace from SUPABASE_REPORT_BUCKET', () => {
  withEnvironment({
    NODE_ENV: 'test',
    SUPABASE_URL: 'https://example.supabase.co\n',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
    SUPABASE_REPORT_BUCKET: 'school-reports\\n\r\n ',
  }, () => {
    const storagePath = require.resolve('../src/config/reportStorage');
    delete require.cache[storagePath];
    try {
      const storage = require(storagePath);
      assert.equal(storage.bucket, 'school-reports');
      assert.equal(storage.configured, true);
    } finally {
      delete require.cache[storagePath];
    }
  });
});

test('production schema readiness rejects missing employee credential columns', () => {
  const { getCredentialSchemaGaps, assertProductionSchemaReady } =
    require('../src/config/schemaReadiness');
  const previousEnvironment = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';

  try {
    const gaps = getCredentialSchemaGaps([
      { table_name: 'users', column_name: 'must_change_password' },
    ]);
    assert.ok(gaps.includes('employee_credentials.password_hash'));
    assert.throws(
      () => assertProductionSchemaReady([], gaps),
      /Production database schema is incomplete/
    );
  } finally {
    if (previousEnvironment === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousEnvironment;
  }
});

test('readiness failure diagnostics distinguish TLS without exposing the error', () => {
  const { getReadinessFailureCategory } =
    require('../src/config/schemaReadiness');

  assert.equal(
    getReadinessFailureCategory(new Error('self-signed certificate in certificate chain')),
    'tls_certificate'
  );
  assert.equal(
    getReadinessFailureCategory({ code: 'ENOTFOUND', message: 'database host unavailable' }),
    'dns'
  );
  assert.equal(
    getReadinessFailureCategory({ code: '28P01' }),
    'authentication'
  );
  assert.equal(
    getReadinessFailureCategory(new Error('Production database schema is incomplete.')),
    'schema'
  );
});

test('Production respects SUPABASE_DB_CA_CERT with strict verification when configured', () => {
  const { resolvePostgresSsl } = require('../src/config/postgresTls');
  assert.deepEqual(
    resolvePostgresSsl(undefined, 'production', 'prod-ca-cert'),
    { ca: 'prod-ca-cert', rejectUnauthorized: true }
  );
  assert.equal(resolvePostgresSsl(undefined, 'production', undefined), true);
});

test('Vercel does not schedule pending-upload cleanup without authorization', () => {
  const config = JSON.parse(fs.readFileSync(
    path.join(__dirname, '..', 'vercel.json'),
    'utf8'
  ));

  assert.equal(config.crons, undefined);
  assert.equal(config.functions['api/[...path].js'].maxDuration, 30);
  assert.deepEqual(config.rewrites, [
    {
      source: '/api/(.*)',
      destination: '/api/[...path].js',
    },
  ]);
});
