const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const jwt = require('jsonwebtoken');
const tls = require('node:tls');

const testSecret = crypto.randomBytes(32).toString('hex');
process.env.JWT_SECRET = testSecret;

const { jwtSecret, validateJwtSecret } = require('../src/config/jwtSecret');

let employeeRecord;
let lastQuery;
const pool = {
  query: async (sql, params) => {
    lastQuery = { sql, params };
    const activeRecord = employeeRecord && employeeRecord.status === 'Active'
      ? employeeRecord
      : null;
    return [activeRecord ? [activeRecord] : [], []];
  },
};
const databasePath = require.resolve('../src/config/database');
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: { pool },
};

const { authenticate, authorize, hasPermission } = require('../src/middleware/auth');
const { resolvePostgresSsl } = require('../src/config/postgresTls');

const makeRequest = (claims) => ({
  req: {
    headers: {
      authorization: `Bearer ${jwt.sign(claims, testSecret)}`,
    },
  },
  res: {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  },
});

const runAuthentication = async (claims) => {
  const { req, res } = makeRequest(claims);
  let nextCalled = false;
  let nextError;
  await authenticate(req, res, (error) => {
    nextCalled = !error;
    nextError = error;
  });
  return { req, res, nextCalled, nextError };
};

const employeeClaims = {
  id: 'emp_teacher_7',
  employee_type: 'teacher',
  employee_id: 7,
  user_source: 'employee',
  username: 'teacher.7',
};

test('JWT configuration rejects missing, short, and placeholder secrets', () => {
  assert.throws(() => validateJwtSecret(undefined), /JWT_SECRET/);
  assert.throws(() => validateJwtSecret('too-short'), /JWT_SECRET/);
  assert.throws(() => validateJwtSecret('a'.repeat(32)), /JWT_SECRET/);
  assert.throws(
    () => validateJwtSecret('replace-with-a-long-random-secret'),
    /JWT_SECRET/
  );

  const example = fs.readFileSync(
    path.join(__dirname, '..', '.env.example'),
    'utf8'
  );
  const exampleSecret = example.match(/^JWT_SECRET=(.*)$/m)[1].trim();
  assert.throws(() => validateJwtSecret(exampleSecret), /JWT_SECRET/);

  const secretPath = require.resolve('../src/config/jwtSecret');
  const originalNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  process.env.JWT_SECRET = '';
  delete require.cache[secretPath];
  assert.throws(() => require(secretPath), /JWT_SECRET/);
  process.env.JWT_SECRET = testSecret;
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = originalNodeEnv;
  delete require.cache[secretPath];
  assert.equal(require(secretPath).jwtSecret, testSecret);
});

test('JWT configuration accepts the injected test secret', () => {
  assert.equal(validateJwtSecret(testSecret), testSecret);
  assert.equal(jwtSecret, testSecret);
});

test('PostgreSQL TLS cannot be disabled in production but remains configurable locally', () => {
  assert.equal(resolvePostgresSsl(undefined, 'production'), true);
  assert.equal(resolvePostgresSsl('require', 'production'), true);
  assert.throws(
    () => resolvePostgresSsl('disable', 'production'),
    /PGSSLMODE=disable is not allowed in production/
  );
  assert.throws(
    () => resolvePostgresSsl('Disable', 'Production'),
    /PGSSLMODE=disable is not allowed in production/
  );
  assert.equal(resolvePostgresSsl('disable', 'development'), false);
  assert.deepEqual(
    resolvePostgresSsl(undefined, 'production', 'test-root-certificate'),
    { ca: 'test-root-certificate', rejectUnauthorized: true }
  );
  assert.deepEqual(
    resolvePostgresSsl(undefined, 'production', '  line-1\\nline-2\\r\\nline-3\\rline-4\r\nline-5\rline-6  '),
    { ca: 'line-1\nline-2\nline-3\nline-4\nline-5\nline-6', rejectUnauthorized: true }
  );
  assert.equal(resolvePostgresSsl(undefined, 'production', '   '), true);
  assert.equal(resolvePostgresSsl(undefined, 'production', '\r\n\t '), true);
  assert.deepEqual(
    resolvePostgresSsl('no-verify', 'production', 'test-root-certificate'),
    { ca: 'test-root-certificate', rejectUnauthorized: true }
  );
  assert.equal(resolvePostgresSsl('no-verify', 'production'), true);
  assert.equal(resolvePostgresSsl('allow', 'production'), true);
  assert.equal(resolvePostgresSsl('prefer', 'production'), true);

  const samplePem = tls.rootCertificates[0].trim();
  const escapedQuotedPem = `"${samplePem.replace(/\n/g, '\\n')}"`;
  assert.deepEqual(
    resolvePostgresSsl(undefined, 'production', escapedQuotedPem),
    { ca: samplePem, rejectUnauthorized: true }
  );

  const bundlePem = `${samplePem}\n${tls.rootCertificates[1].trim()}`;
  assert.deepEqual(
    resolvePostgresSsl(undefined, 'production', bundlePem),
    { ca: bundlePem, rejectUnauthorized: true }
  );

  assert.throws(
    () => resolvePostgresSsl(undefined, 'production', '-----BEGIN CERTIFICATE-----\nMIIB'),
    /not a complete PEM certificate/
  );
  assert.throws(
    () => resolvePostgresSsl(
      undefined,
      'production',
      `${samplePem}\n-----BEGIN CERTIFICATE-----\ntruncated`
    ),
    /not a complete PEM certificate/
  );
  assert.throws(
    () => resolvePostgresSsl(
      undefined,
      'production',
      '-----BEGIN CERTIFICATE-----\nINVALIDDATA\n-----END CERTIFICATE-----'
    ),
    /invalid X\.509 PEM certificate/
  );
});

test('employee token is rejected when its record is missing or inactive', async (t) => {
  for (const [label, record] of [
    ['missing', null],
    ['inactive', { id: 7, status: 'Inactive' }],
  ]) {
    await t.test(label, async () => {
      employeeRecord = record;
      const { res, nextCalled } = await runAuthentication(employeeClaims);

      assert.equal(nextCalled, false);
      assert.equal(res.statusCode, 401);
      assert.match(res.body.message, /Employee not found or deactivated/);
      assert.match(lastQuery.sql, /e\.status = 'Active'/);
      assert.deepEqual(lastQuery.params, [7]);
    });
  }
});

test('employee role and permissions come from trusted server data, not token claims', async () => {
  employeeRecord = {
    id: 7,
    credential_id: 1,
    employee_code: 'T-007',
    full_name: 'Trusted Teacher',
    username: 'trusted.teacher',
    must_change_password: false,
    email: 'teacher@example.test',
    phone: '555-0100',
    status: 'Active',
    school_id: 3,
    school_name: 'Trusted School',
  };
  const { req, res, nextCalled } = await runAuthentication({
    ...employeeClaims,
    role: 'Administrator',
    role_name: 'Administrator',
    role_label: 'Administrator',
    permissions: ['*'],
    permission_matrix: { everything: true },
    employee_code: 'FORGED',
    school_id: 999,
  });

  assert.equal(nextCalled, true);
  assert.equal(req.user.role_name, 'Teacher');
  assert.equal(req.user.username, 'trusted.teacher');
  assert.equal(req.user.employee_type, 'teacher');
  assert.equal(req.user.employee_id, 7);
  assert.equal(req.user.employee_code, 'T-007');
  assert.equal(req.user.school_id, 3);
  assert.deepEqual(req.user.permissions, ['dashboard', 'profile', 'id-cards', 'attendance']);
  assert.equal(req.user.permission_matrix, null);

  let authorized = false;
  authorize('Administrator')(req, res, () => { authorized = true; });
  assert.equal(authorized, false);
  assert.equal(res.statusCode, 403);

  res.statusCode = null;
  hasPermission('users')(req, res, () => { authorized = true; });
  assert.equal(authorized, false);
  assert.equal(res.statusCode, 403);

  let employeePermissionGranted = false;
  hasPermission('attendance')(req, res, () => { employeePermissionGranted = true; });
  assert.equal(employeePermissionGranted, true);
});
