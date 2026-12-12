const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');

const testSecret = crypto.randomBytes(32).toString('hex');
process.env.JWT_SECRET = testSecret;

const {
  CONFIRMATION_PHRASE,
  PRODUCTION_PROJECT_REF,
  STAGING_PROJECT_REF,
  assertStagingCleanupEnvironment,
  buildCleanupPlan,
} = require('../src/utils/stagingCleanup');

const VALID_STAGING_ENV = {
  NODE_ENV: 'production',
  VERCEL: '1',
  VERCEL_ENV: 'preview',
  SUPABASE_URL: `https://${STAGING_PROJECT_REF}.supabase.co`,
  SUPABASE_DB_URL: `postgresql://postgres.${STAGING_PROJECT_REF}:test-pw@aws-1-eu-west-1.pooler.supabase.com:6543/postgres`,
};

const sampleDataset = () => ({
  schools: [
    { id: 1, code: 'sc001', name: 'adama', status: 'Active' },
    { id: 3, code: 'E2E-991', name: 'E2E_TEST_School_A', status: 'Inactive' },
  ],
  users: [
    {
      id: 1,
      full_name: 'Bureau Administrator',
      username: 'bureau.admin',
      email: 'admin@wachale.edu.et',
      school_id: null,
      status: 'Active',
      role_name: 'Administrator',
    },
    {
      id: 3,
      full_name: 'E2E_TEST_Manager_R',
      username: 'e2e.mgr.r',
      email: 'e2e.mgr.r@test.invalid',
      school_id: 3,
      status: 'Inactive',
      role_name: 'SchoolManager',
    },
    {
      id: 4,
      full_name: 'Adama Real Manager',
      username: 'adama.manager',
      email: 'manager@wachale.edu.et',
      school_id: 1,
      status: 'Active',
      role_name: 'SchoolManager',
    },
  ],
  teachers: [
    { id: 1, tid: 'E2E-T991', name: 'E2E_TEST_Teacher_1', school_id: 3, custom_username: 'e2e.t991' },
    { id: 2, tid: 'T-001', name: 'Legitimate Teacher', school_id: 1, custom_username: 'legit.teacher' },
  ],
  staff: [
    { id: 2, sid: 'S-001', name: 'Legitimate Staff', school_id: 1, custom_username: 'legit.staff' },
  ],
  reports: [
    {
      id: 1,
      school_id: 3,
      submitted_by: 3,
      title: 'E2E_TEST_Report_PDF',
      attachment_storage_name: '11111111-1111-4111-8111-111111111111.secure',
    },
    {
      id: 2,
      school_id: 3,
      submitted_by: 3,
      title: 'E2E_TEST_Report_PNG',
      attachment_storage_name: '22222222-2222-4222-8222-222222222222.secure',
    },
    {
      id: 3,
      school_id: 3,
      submitted_by: 3,
      title: 'E2E_TEST_Report_JPG',
      attachment_storage_name: '33333333-3333-4333-8333-333333333333.secure',
    },
    {
      id: 99,
      school_id: 1,
      submitted_by: 4,
      title: 'E2E_TEST_Report_SpoofedName',
      attachment_storage_name: '99999999-9999-4999-8999-999999999999.secure',
    },
  ],
  attendanceRows: [
    { id: 10, employee_id: 1, employee_type: 'teacher', school_id: 3, date: '2026-12-12' },
    { id: 11, employee_id: 1, employee_type: 'staff', school_id: 3, date: '2026-12-12' },
    { id: 12, employee_id: 2, employee_type: 'teacher', school_id: 1, date: '2026-12-12' },
    { id: 13, employee_id: 1, employee_type: 'teacher', school_id: 3, date: '2026-12-11' },
  ],
  assignments: [
    { id: 1, user_id: 3, school_id: 3, status: 'Inactive' },
    { id: 2, user_id: 4, school_id: 1, status: 'Active' },
  ],
  actorUserId: 1,
  attendanceDate: '2026-12-12',
});

test('staging cleanup environment rejects Production Vercel and Production Supabase refs', () => {
  assert.throws(
    () => assertStagingCleanupEnvironment({ ...VALID_STAGING_ENV, VERCEL_ENV: 'production' }),
    /disabled in Production/
  );
  assert.throws(
    () => assertStagingCleanupEnvironment({
      ...VALID_STAGING_ENV,
      SUPABASE_URL: `https://${PRODUCTION_PROJECT_REF}.supabase.co`,
    }),
    /Production Supabase project/
  );
  assert.throws(
    () => assertStagingCleanupEnvironment({
      ...VALID_STAGING_ENV,
      SUPABASE_DB_URL: `postgresql://postgres.${PRODUCTION_PROJECT_REF}:pw@aws-1-eu-west-1.pooler.supabase.com:6543/postgres`,
    }),
    /Production Supabase project/
  );
  assert.throws(
    () => assertStagingCleanupEnvironment({
      ...VALID_STAGING_ENV,
      SUPABASE_URL: 'https://other-project.supabase.co',
    }),
    /authorized Staging Supabase project/
  );
  assert.doesNotThrow(() => assertStagingCleanupEnvironment(VALID_STAGING_ENV));
});

test('cleanup planner never selects sc001/adama or legitimate users, employees, reports, or attendance', () => {
  const plan = buildCleanupPlan(sampleDataset());

  assert.deepEqual(plan.schools.map((s) => s.code), ['E2E-991']);
  assert.deepEqual(plan.users.map((u) => u.username), ['e2e.mgr.r']);
  assert.deepEqual(plan.teachers.map((t) => t.tid), ['E2E-T991']);
  assert.deepEqual(plan.staff, []);
  assert.deepEqual(plan.reports.map((r) => r.title), [
    'E2E_TEST_Report_PDF',
    'E2E_TEST_Report_PNG',
    'E2E_TEST_Report_JPG',
  ]);
  assert.deepEqual(plan.storagePaths, [
    '11111111-1111-4111-8111-111111111111.secure',
    '22222222-2222-4222-8222-222222222222.secure',
    '33333333-3333-4333-8333-333333333333.secure',
  ]);
  // Attendance id 12 (sc001 on 2026-12-12) and id 13 (different date 2026-12-11) must never be matched
  assert.deepEqual(plan.attendance.map((a) => a.id), [10, 11]);
});

test('cleanup planner preserves test schools and test users referenced by non-test records', () => {
  const dataset = sampleDataset();
  dataset.teachers.push({
    id: 50,
    tid: 'T-999',
    name: 'Real Teacher Temporarily Assigned',
    school_id: 3,
    custom_username: 'real.temp',
  });
  dataset.reports.push({
    id: 100,
    school_id: 1,
    submitted_by: 3,
    title: 'Legitimate Annual Report',
    attachment_storage_name: null,
  });

  const plan = buildCleanupPlan(dataset);
  assert.deepEqual(plan.schools, []);
  assert.deepEqual(plan.users, []);
  assert.deepEqual(plan.skippedDueToReferences.schoolIds, [3]);
  assert.deepEqual(plan.skippedDueToReferences.userIds, [3]);
});

test('maintenance staging cleanup routes enforce auth, role, confirmation, FK order, storage removal, and audit logs', async (t) => {
  const dataset = sampleDataset();
  const operations = [];
  let failStorageRemove = false;
  let activeSystemUser = dataset.users[0];
  let committed = false;
  let rolledBack = false;

  const mockConnection = {
    beginTransaction: async () => { operations.push('BEGIN'); },
    query: async (sql, params = []) => {
      if (sql.trimStart().startsWith('SELECT')) {
        if (sql.includes('FROM schools')) return [dataset.schools, []];
        if (sql.includes('FROM users u JOIN roles r')) return [dataset.users, []];
        if (sql.includes('FROM teachers')) return [dataset.teachers, []];
        if (sql.includes('FROM staff')) return [dataset.staff, []];
        if (sql.includes('FROM school_reports')) return [dataset.reports, []];
        if (sql.includes('FROM attendance')) return [dataset.attendanceRows, []];
        if (sql.includes('FROM school_manager_assignments')) return [dataset.assignments, []];
      }

      operations.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      return [{ affectedRows: params.length || 1 }, []];
    },
    commit: async () => { committed = true; operations.push('COMMIT'); },
    rollback: async () => { rolledBack = true; operations.push('ROLLBACK'); },
    release: () => {},
  };

  const mockPool = {
    query: async (sql, params = []) => {
      if (sql.includes('FROM users u') && sql.includes('JOIN roles r') && sql.includes('WHERE u.id = ?')) {
        return [[{ ...activeSystemUser, permissions: '["*"]' }], []];
      }
      if (sql.includes('FROM school_manager_assignments a')) {
        return [[{ school_id: 1 }], []];
      }
      return mockConnection.query(sql, params);
    },
    getConnection: async () => mockConnection,
  };

  const removedBatches = [];
  const mockStorage = {
    remove: async (paths) => {
      operations.push({ storageRemove: paths });
      if (failStorageRemove) {
        return { data: null, error: { message: 'storage failure' } };
      }
      removedBatches.push(paths);
      return { data: paths.map((name) => ({ name })), error: null };
    },
  };

  const previousEnv = new Map(
    Object.keys(VALID_STAGING_ENV).map((k) => [k, process.env[k]])
  );
  Object.assign(process.env, VALID_STAGING_ENV);

  const databasePath = require.resolve('../src/config/database');
  const storagePath = require.resolve('../src/config/reportStorage');
  const routePath = require.resolve('../src/routes/stagingCleanup');
  const prevDbCache = require.cache[databasePath];
  const prevStorageCache = require.cache[storagePath];
  const prevRouteCache = require.cache[routePath];

  require.cache[databasePath] = {
    id: databasePath,
    filename: databasePath,
    loaded: true,
    exports: {
      pool: mockPool,
      dbError: (err) => ({ status: 500, message: err.message }),
    },
  };
  require.cache[storagePath] = {
    id: storagePath,
    filename: storagePath,
    loaded: true,
    exports: {
      bucket: 'school-reports',
      configured: true,
      getStorage: () => mockStorage,
    },
  };
  delete require.cache[routePath];

  const app = express();
  app.use(express.json());
  app.use('/api/maintenance', require('../src/routes/stagingCleanup'));

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();

  const adminToken = jwt.sign({ id: 1 }, testSecret);
  const managerToken = jwt.sign({ id: 4 }, testSecret);

  const callRoute = async (method, path, token, body) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    return { status: res.status, json: await res.json() };
  };

  t.after(() => {
    server.close();
    server.closeAllConnections?.();
    if (prevDbCache) require.cache[databasePath] = prevDbCache;
    else delete require.cache[databasePath];
    if (prevStorageCache) require.cache[storagePath] = prevStorageCache;
    else delete require.cache[storagePath];
    if (prevRouteCache) require.cache[routePath] = prevRouteCache;
    else delete require.cache[routePath];
    for (const [k, v] of previousEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  // 1. Unauthenticated rejected
  const unauth = await callRoute('GET', '/api/maintenance/staging-e2e-cleanup');
  assert.equal(unauth.status, 401);

  // 2. Non-Admin rejected
  activeSystemUser = dataset.users[2];
  const forbiddenManager = await callRoute('POST', '/api/maintenance/staging-e2e-cleanup', managerToken, {
    confirm: true,
    confirmation_text: CONFIRMATION_PHRASE,
  });
  assert.equal(forbiddenManager.status, 403);

  // 3. Missing confirmation rejected
  activeSystemUser = dataset.users[0];
  const unconfirmed = await callRoute('POST', '/api/maintenance/staging-e2e-cleanup', adminToken, {
    confirm: true,
    confirmation_text: 'wrong',
  });
  assert.equal(unconfirmed.status, 422);

  // 4. Production environment blocked
  process.env.VERCEL_ENV = 'production';
  const prodBlocked = await callRoute('POST', '/api/maintenance/staging-e2e-cleanup', adminToken, {
    confirm: true,
    confirmation_text: CONFIRMATION_PHRASE,
  });
  assert.equal(prodBlocked.status, 403);
  process.env.VERCEL_ENV = 'preview';

  // 5. Admin preview returns exact disposable targets
  const previewRes = await callRoute('GET', '/api/maintenance/staging-e2e-cleanup?attendance_date=2026-12-12', adminToken);
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.json.available, true);
  assert.equal(previewRes.json.data.counts.reports, 3);
  assert.equal(previewRes.json.data.counts.storageObjects, 3);
  assert.equal(previewRes.json.data.counts.attendance, 2);
  assert.equal(previewRes.json.data.counts.teachers, 1);
  assert.equal(previewRes.json.data.counts.users, 1);
  assert.equal(previewRes.json.data.counts.schools, 1);

  // 6. Storage failure rolls back cleanly without deleting DB rows
  operations.length = 0;
  committed = false;
  rolledBack = false;
  failStorageRemove = true;
  const storageFailRes = await callRoute('POST', '/api/maintenance/staging-e2e-cleanup', adminToken, {
    attendance_date: '2026-12-12',
    confirm: true,
    confirmation_text: CONFIRMATION_PHRASE,
  });
  assert.equal(storageFailRes.status, 503);
  assert.equal(committed, false);
  assert.equal(rolledBack, true);
  assert.equal(operations.some((op) => typeof op === 'object' && op.sql?.startsWith('DELETE')), false);

  // 7. Full cleanup executes in strict FK order, removes Storage objects, audits, and preserves legitimate IDs
  operations.length = 0;
  committed = false;
  rolledBack = false;
  failStorageRemove = false;
  const auditLogs = [];
  const originalInfo = console.info;
  console.info = (...args) => auditLogs.push(args.join(' '));
  let cleanupRes;
  try {
    cleanupRes = await callRoute('POST', '/api/maintenance/staging-e2e-cleanup', adminToken, {
      attendance_date: '2026-12-12',
      confirm: true,
      confirmation_text: CONFIRMATION_PHRASE,
    });
  } finally {
    console.info = originalInfo;
  }

  assert.equal(cleanupRes.status, 200);
  assert.equal(committed, true);
  assert.equal(rolledBack, false);
  assert.deepEqual(removedBatches, [[
    '11111111-1111-4111-8111-111111111111.secure',
    '22222222-2222-4222-8222-222222222222.secure',
    '33333333-3333-4333-8333-333333333333.secure',
  ]]);

  const deleteSqlOrder = operations
    .filter((op) => typeof op === 'object' && op.sql)
    .map((op) => op.sql.match(/^DELETE FROM (\w+)/)?.[1]);
  assert.deepEqual(deleteSqlOrder, [
    'school_report_events',
    'school_reports',
    'attendance',
    'employee_transfer_history_clears',
    'transfers',
    'employee_credentials',
    'account_usernames',
    'teachers',
    'school_manager_assignments',
    'account_usernames',
    'login_logs',
    'users',
    'schools',
  ]);

  // Verify legitimate IDs (school 1, report 99, attendance 12 & 13, teacher 2, user 1 & 4) never appear in deletes
  const deleteOps = operations.filter((op) => typeof op === 'object' && op.sql);
  for (const op of deleteOps) {
    if (op.sql.startsWith('DELETE FROM schools')) assert.deepEqual(op.params, [3]);
    if (op.sql.startsWith('DELETE FROM users')) assert.deepEqual(op.params, [3]);
    if (op.sql.startsWith('DELETE FROM teachers')) assert.deepEqual(op.params, [1]);
    if (op.sql.startsWith('DELETE FROM attendance')) assert.deepEqual(op.params, [10, 11]);
    if (op.sql.startsWith('DELETE FROM school_reports')) assert.deepEqual(op.params, [1, 2, 3]);
  }

  assert.equal(
    auditLogs.some((line) => line.includes('[AUDIT] staging_e2e_cleanup') && line.includes('E2E-991') && line.includes('e2e.mgr.r')),
    true
  );
});
