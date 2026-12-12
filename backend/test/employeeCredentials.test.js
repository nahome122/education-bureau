const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');

const testSecret = crypto.randomBytes(32).toString('hex');
process.env.JWT_SECRET = testSecret;

let passwordHash;
let mustChangePassword = true;
let username = 'test.teacher';
let systemUser = null;
let managerAssignment = { school_id: 3, school_name: 'Test School' };
let canResetEmployee = false;
let canCreateEmployee = false;
let issuedCredential;
let createdEmployeeId;
const connectionEvents = [];
const employeeLookupQueries = [];
const employee = {
  id: 7,
  employee_code: 'T-007',
  full_name: 'Test Teacher',
  email: 'teacher@example.test',
  phone: null,
  status: 'Active',
  school_id: 3,
  school_name: 'Test School',
};

const pool = {
  query: async (sql, params = []) => {
    if (sql.includes('FROM users u') && sql.includes('JOIN roles r')) {
      return [systemUser ? [systemUser] : [], []];
    }
    if (sql.includes('FROM school_manager_assignments a')) {
      return [managerAssignment ? [managerAssignment] : [], []];
    }
    if (sql.includes('FROM teachers t') && sql.includes('employee_credentials c')) {
      employeeLookupQueries.push({ sql, params });
      return [[{
        id: employee.id,
        emp_code: employee.employee_code,
        name: employee.full_name,
        email: employee.email,
        phone: employee.phone,
        status: employee.status,
        school_id: employee.school_id,
        custom_username: username,
        password_hash: passwordHash,
        must_change_password: mustChangePassword,
        school_name: employee.school_name,
      }], []];
    }
    if (sql.includes('FROM staff t') && sql.includes('employee_credentials c')) {
      employeeLookupQueries.push({ sql, params });
      return [[], []];
    }
    if (sql.includes('SELECT id FROM teachers WHERE tid = ?')) return [[], []];
    if (sql.includes('FROM teachers e') && sql.includes('employee_credentials c')) {
      return [[{
        id: employee.id,
        credential_id: 1,
        employee_code: employee.employee_code,
        full_name: employee.full_name,
        username,
        must_change_password: mustChangePassword,
        email: employee.email,
        phone: employee.phone,
        status: employee.status,
        school_id: employee.school_id,
        school_name: employee.school_name,
      }], []];
    }
    if (sql.includes('SELECT password_hash FROM employee_credentials')) {
      return [[{ password_hash: passwordHash }], []];
    }
    if (sql.includes('UPDATE employee_credentials')) {
      passwordHash = params[0] || passwordHash;
      mustChangePassword = false;
      return [{ affectedRows: 1 }, []];
    }
    if (sql.includes('SELECT username_normalized, teacher_id, staff_id FROM account_usernames')) {
      return [[], []];
    }
    if (sql.includes('INSERT INTO login_logs')) return [{ affectedRows: 1 }, []];
    throw new Error(`Unexpected query: ${sql}`);
  },
  getConnection: async () => ({
    query: async (sql, params = []) => {
      if (sql.includes('INSERT INTO teachers (tid, name')) {
        connectionEvents.push('employee-insert');
        createdEmployeeId = 70;
        return [{ insertId: createdEmployeeId, affectedRows: 1 }, []];
      }
      if (
        sql.includes('SELECT id, name, custom_username, school_id') &&
        sql.includes('FROM teachers')
      ) {
        return [canResetEmployee || canCreateEmployee
          ? [{ id: 7, name: employee.full_name, custom_username: null, school_id: 3 }]
          : [], []];
      }
      if (sql.includes('SELECT id, username FROM employee_credentials')) return [[], []];
      if (sql.includes('SELECT username_normalized, teacher_id, staff_id FROM account_usernames')) return [[], []];
      if (sql.includes('SELECT username_normalized FROM account_usernames WHERE teacher_id')) return [[], []];
      if (sql.includes('INSERT INTO account_usernames')) {
        connectionEvents.push('username-reservation');
        return [{ affectedRows: 1 }, []];
      }
      if (sql.includes('INSERT INTO employee_credentials')) {
        connectionEvents.push('credential-insert');
        issuedCredential = { params, sql };
        return [{ insertId: 1, affectedRows: 1 }, []];
      }
      if (sql.includes('UPDATE teachers SET custom_username')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected connection query: ${sql}`);
    },
    beginTransaction: async () => { connectionEvents.push('begin'); },
    commit: async () => { connectionEvents.push('commit'); },
    rollback: async () => {},
    release: () => {},
  }),
};

const databasePath = require.resolve('../src/config/database');
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: { pool, dbError: () => ({ status: 500, message: 'Unexpected database query.' }) },
};

const authRouter = require('../src/routes/auth');
const employeeCredentialsRouter = require('../src/routes/employeeCredentials');
const teachersRouter = require('../src/routes/teachers');
const { authenticate } = require('../src/middleware/auth');
const { generateTemporaryPassword, issueEmployeeCredentials } =
  require('../src/utils/employeeCredentials');
const { readLegacyDefaultPasswords } = require('../testSupport/legacyDefaultPasswords');

const app = express();
app.use(express.json());
app.use('/api/auth', authRouter);
app.use('/api/employee-credentials', employeeCredentialsRouter);
app.use('/api/teachers', teachersRouter);
app.get('/api/protected', authenticate, (req, res) => res.json({ success: true }));

test('employee temporary passwords are random, hashed, and forced to change', async () => {
  const statements = [];
  const connection = {
    query: async (sql, params = []) => {
      statements.push({ sql, params });
      if (sql.includes('SELECT id, username FROM employee_credentials')) return [[], []];
      if (sql.includes('SELECT username_normalized, teacher_id, staff_id FROM account_usernames')) return [[], []];
      if (sql.includes('SELECT username_normalized FROM account_usernames WHERE teacher_id')) return [[], []];
      if (sql.includes('INSERT INTO account_usernames')) return [{ affectedRows: 1 }, []];
      if (sql.includes('INSERT INTO employee_credentials')) return [{ insertId: 1, affectedRows: 1 }, []];
      if (sql.includes('UPDATE teachers SET custom_username')) return [{ affectedRows: 1 }, []];
      throw new Error(`Unexpected credential query: ${sql}`);
    },
  };

  const issued = await issueEmployeeCredentials(connection, 'teacher', 7, 'Test Teacher');
  assert.notEqual(issued.temporaryPassword, await generateTemporaryPassword());
  const credentialLookup = statements.find(({ sql }) =>
    sql.includes('SELECT id, username FROM employee_credentials')
  );
  const insert = statements.find(({ sql }) => sql.includes('INSERT INTO employee_credentials'));
  const usernameReservation = statements.find(({ sql }) =>
    sql.includes('INSERT INTO account_usernames')
  );
  assert.match(insert.sql, /must_change_password/);
  assert.match(insert.sql, /VALUES \(\?, \?, \?, TRUE\)/);
  assert.equal(insert.params[0], 7);
  assert.equal(insert.params[1], issued.username);
  assert.match(credentialLookup.sql, /FOR UPDATE/);
  assert.equal(await bcrypt.compare(issued.temporaryPassword, insert.params[2]), true);
  assert.equal(usernameReservation.params[0], issued.username);
  assert.equal(usernameReservation.params[1], 7);
});

test('employee login uses its individual hash and blocks access until password change', async () => {
  const temporaryPassword = generateTemporaryPassword();
  passwordHash = await bcrypt.hash(temporaryPassword, 4);
  mustChangePassword = true;
  employeeLookupQueries.length = 0;

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const invalid = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: 'not-the-issued-password' }),
    });
    assert.equal(invalid.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password: temporaryPassword }),
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    assert.equal(loginBody.user.must_change_password, true);
    assert.equal(employeeLookupQueries.length, 4);
    assert.equal(employeeLookupQueries.every(({ sql, params }) =>
      sql.includes('WHERE LOWER(c.username) = LOWER(?)') &&
      params[0] === username
    ), true);

    const blocked = await fetch(`${baseUrl}/api/protected`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).code, 'PASSWORD_CHANGE_REQUIRED');

    const unchanged = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        current_password: temporaryPassword,
        new_password: temporaryPassword,
      }),
    });
    assert.equal(unchanged.status, 422);
    assert.equal(mustChangePassword, true);

    const rejectedDefault = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        current_password: temporaryPassword,
        new_password: readLegacyDefaultPasswords()[0],
      }),
    });
    assert.equal(rejectedDefault.status, 422);
    assert.equal(mustChangePassword, true);

    const changed = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${loginBody.token}`,
      },
      body: JSON.stringify({
        current_password: temporaryPassword,
        new_password: 'a-unique-new-password',
      }),
    });
    assert.equal(changed.status, 200);
    assert.equal(mustChangePassword, false);

    const allowed = await fetch(`${baseUrl}/api/protected`, {
      headers: { Authorization: `Bearer ${loginBody.token}` },
    });
    assert.equal(allowed.status, 200);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('School Managers cannot reset credentials outside their assigned school', async () => {
  systemUser = {
    id: 12,
    full_name: 'Test Manager',
    username: 'test.manager',
    email: null,
    phone: null,
    role_id: 2,
    permission_matrix: null,
    school_id: 3,
    department_id: null,
    status: 'Active',
    role_name: 'SchoolManager',
    role_label: 'School Manager',
    permissions: '[]',
    school_name: 'Test School',
    must_change_password: false,
  };
  managerAssignment = { school_id: 3, school_name: 'Test School' };
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/employee-credentials/teacher/99/reset`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt.sign({ id: systemUser.id }, testSecret)}`,
          'Content-Type': 'application/json',
        },
      }
    );
    assert.equal(response.status, 404);
  } finally {
    systemUser = null;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('Administrator enrollment creates an employee credential in the same transaction', async () => {
  systemUser = {
    id: 1,
    full_name: 'Test Administrator',
    username: 'test.admin',
    email: null,
    phone: null,
    role_id: 1,
    permission_matrix: null,
    school_id: null,
    department_id: null,
    status: 'Active',
    role_name: 'Administrator',
    role_label: 'Administrator',
    permissions: '["*"]',
    school_name: '',
    must_change_password: false,
  };
  canCreateEmployee = true;
  connectionEvents.length = 0;
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/teachers`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt.sign({ id: systemUser.id }, testSecret)}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ tid: 'T-070', name: employee.full_name }),
      }
    );
    assert.equal(response.status, 201);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(result.id, createdEmployeeId);
    assert.equal(typeof result.temporary_password, 'string');
    assert.equal(await bcrypt.compare(result.temporary_password, issuedCredential.params[2]), true);
    assert.ok(connectionEvents.indexOf('begin') < connectionEvents.indexOf('employee-insert'));
    assert.ok(connectionEvents.indexOf('employee-insert') < connectionEvents.indexOf('credential-insert'));
    assert.ok(connectionEvents.indexOf('credential-insert') < connectionEvents.indexOf('commit'));
  } finally {
    systemUser = null;
    canCreateEmployee = false;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('Administrator can issue a unique one-time employee password', async () => {
  systemUser = {
    id: 1,
    full_name: 'Test Administrator',
    username: 'test.admin',
    email: null,
    phone: null,
    role_id: 1,
    permission_matrix: null,
    school_id: null,
    department_id: null,
    status: 'Active',
    role_name: 'Administrator',
    role_label: 'Administrator',
    permissions: '["*"]',
    school_name: '',
    must_change_password: false,
  };
  canResetEmployee = true;
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const response = await fetch(
      `http://127.0.0.1:${server.address().port}/api/employee-credentials/teacher/7/reset`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${jwt.sign({ id: systemUser.id }, testSecret)}`,
          'Content-Type': 'application/json',
        },
      }
    );
    assert.equal(response.status, 200);
    const result = await response.json();
    assert.equal(result.username, 'test.teacher');
    assert.equal(typeof result.temporary_password, 'string');
    assert.equal(result.temporary_password.length >= 24, true);
    assert.equal(await bcrypt.compare(result.temporary_password, issuedCredential.params[2]), true);
    assert.equal(result.password_hash, undefined);
  } finally {
    systemUser = null;
    canResetEmployee = false;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('system accounts requiring password change cannot access protected routes', async () => {
  systemUser = {
    id: 1,
    full_name: 'Test Administrator',
    username: 'test.admin',
    email: null,
    phone: null,
    role_id: 1,
    permission_matrix: null,
    school_id: null,
    department_id: null,
    status: 'Active',
    role_name: 'Administrator',
    role_label: 'Administrator',
    permissions: '["*"]',
    school_name: '',
    must_change_password: true,
  };
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/protected`, {
      headers: { Authorization: `Bearer ${jwt.sign({ id: systemUser.id }, testSecret)}` },
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, 'PASSWORD_CHANGE_REQUIRED');
  } finally {
    systemUser = null;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
