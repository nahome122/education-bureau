const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { readLegacyDefaultPasswords } = require('../testSupport/legacyDefaultPasswords');

const testSecret = crypto.randomBytes(32).toString('hex');
process.env.JWT_SECRET = testSecret;

let managerAssignment;
let systemUser;
let failConnectionAcquisition = false;
let lastDepartmentQuery;
const pool = {
  query: async (sql, params = []) => {
    if (sql.includes('FROM teachers e') || sql.includes('FROM staff e')) {
      const employeeType = sql.includes('FROM teachers e') ? 'teacher' : 'staff';
      const employeeId = Number(params[0]);
      return [[{
        id: employeeId,
        credential_id: 1,
        employee_code: employeeType === 'teacher' ? 'T-007' : 'S-007',
        full_name: 'Test Employee',
        username: 'test.employee',
        must_change_password: false,
        email: null,
        phone: null,
        status: 'Active',
        school_id: 3,
        school_name: 'Test School',
      }], []];
    }
    if (sql.includes('FROM school_manager_assignments a')) {
      return [managerAssignment ? [managerAssignment] : [], []];
    }
    if (sql.includes('FROM users u') && sql.includes('JOIN roles r')) {
      return [[systemUser], []];
    }
    if (sql.includes('SELECT COUNT(*) AS total FROM (')) {
      return [[{ total: 0 }], []];
    }
    if (sql.includes('FROM departments d')) {
      lastDepartmentQuery = { sql, params };
      return [[], []];
    }
    if (sql.includes('SELECT id, name FROM schools WHERE status =')) {
      return [[{ id: 3, name: 'Test School A' }, { id: 4, name: 'Test School B' }], []];
    }
    if (sql.includes('FROM schools s WHERE') || sql.includes('FROM positions p')) {
      return [[], []];
    }
    throw new Error('Unexpected database query in authorization test.');
  },
  getConnection: async () => {
    if (failConnectionAcquisition) throw new Error('Database connection unavailable.');
    throw new Error('Unexpected connection acquisition in authorization test.');
  },
};

const databasePath = require.resolve('../src/config/database');
require.cache[databasePath] = {
  id: databasePath,
  filename: databasePath,
  loaded: true,
  exports: {
    pool,
    dbError: () => ({ status: 500, message: 'Unexpected database query.' }),
  },
};

const app = express();
app.use(express.json());
app.use('/api/teachers', require('../src/routes/teachers'));
app.use('/api/staff', require('../src/routes/staff'));
app.use('/api/users', require('../src/routes/users'));
app.use('/api/schools', require('../src/routes/schools'));
app.use('/api/departments', require('../src/routes/departments'));
app.use('/api/positions', require('../src/routes/positions'));
app.use('/api/reports', require('../src/routes/reports'));
app.use('/api/transfers', require('../src/routes/transfers'));

const employeeToken = (employeeType) => jwt.sign({
  id: `emp_${employeeType}_7`,
  employee_type: employeeType,
  employee_id: 7,
  user_source: 'employee',
}, testSecret);
const systemToken = (id) => jwt.sign({ id }, testSecret);

test('Teacher and Staff tokens cannot query school-wide lists or reports', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const { port } = server.address();
    const endpoints = [
      '/api/teachers',
      '/api/staff',
      '/api/schools',
      '/api/departments',
      '/api/positions',
      '/api/reports/dashboard',
      '/api/reports/attendance?school_id=999',
    ];

    for (const employeeType of ['teacher', 'staff']) {
      await t.test(employeeType, async () => {
        for (const endpoint of endpoints) {
          const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
            headers: { Authorization: `Bearer ${employeeToken(employeeType)}` },
          });
          assert.equal(response.status, 403, `${employeeType} access to ${endpoint}`);
        }
      });
    }

    for (const role of ['SchoolManager', 'AttendanceOfficer']) {
      systemUser = {
        id: role === 'SchoolManager' ? 12 : 13,
        full_name: 'Test User',
        username: 'test.user',
        email: null,
        phone: null,
        role_id: role === 'SchoolManager' ? 2 : 3,
        permission_matrix: null,
        school_id: 3,
        department_id: null,
        status: 'Active',
        role_name: role,
        role_label: role,
        permissions: '[]',
        school_name: 'Test School',
      };
      managerAssignment = role === 'SchoolManager'
        ? { school_id: 3, school_name: 'Test School' }
        : null;
      const response = await fetch(
        `http://127.0.0.1:${port}/api/reports/attendance?school_id=999`,
        { headers: { Authorization: `Bearer ${systemToken(systemUser.id)}` } }
      );
      assert.equal(response.status, 403, `${role} cross-school attendance report access`);
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('School-wide routes require an active manager assignment or an officer school', async () => {
  const { requireSchoolManagerAssignment } = require('../src/middleware/schoolScope');
  const makeResponse = () => ({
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
  });

  const teacherResponse = makeResponse();
  await requireSchoolManagerAssignment(
    { user: { role_name: 'Teacher' } },
    teacherResponse,
    () => assert.fail('Teacher must not reach school-wide route handlers.')
  );
  assert.equal(teacherResponse.statusCode, 403);

  const managerResponse = makeResponse();
  await requireSchoolManagerAssignment(
    { user: { id: 12, role_name: 'SchoolManager' } },
    managerResponse,
    () => assert.fail('Manager without an active assignment must be denied.')
  );
  assert.equal(managerResponse.statusCode, 403);

  const officerResponse = makeResponse();
  await requireSchoolManagerAssignment(
    { user: { role_name: 'AttendanceOfficer', school_id: null } },
    officerResponse,
    () => assert.fail('Officer without an assigned school must be denied.')
  );
  assert.equal(officerResponse.statusCode, 403);
});

test('Administrator cannot create a system account with a legacy default password', async () => {
  systemUser = {
    id: 1,
    full_name: 'Test Administrator',
    username: 'test.admin',
    email: 'admin@example.test',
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
  };
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${systemToken(systemUser.id)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        full_name: 'Test User',
        username: 'test.user',
        email: 'user@example.test',
        password: readLegacyDefaultPasswords()[0],
        role_id: 2,
      }),
    });
    const result = await response.json();
    assert.equal(response.status, 422);
    assert.ok(result.errors.some(({ message }) =>
      message === 'Known default passwords cannot be used.'
    ));
  } finally {
    systemUser = null;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('Schools, departments, and positions endpoints follow the documented role matrix', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const { port } = server.address();
    const endpoints = [
      '/api/schools',
      '/api/departments',
      '/api/positions',
    ];

    for (const role of ['SchoolManager', 'AttendanceOfficer', 'Teacher', 'Staff']) {
      systemUser = {
        id: 20,
        full_name: 'Test User',
        username: 'test.user',
        email: null,
        phone: null,
        role_id: 2,
        permission_matrix: null,
        school_id: 3,
        department_id: null,
        status: 'Active',
        role_name: role,
        role_label: role,
        permissions: '[]',
        school_name: 'Test School',
      };
      managerAssignment = role === 'SchoolManager'
        ? { school_id: 3, school_name: 'Test School' }
        : null;

      for (const endpoint of endpoints) {
        const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
          headers: { Authorization: `Bearer ${systemToken(systemUser.id)}` },
        });
        const managerDepartmentRead =
          role === 'SchoolManager' && endpoint === '/api/departments';
        assert.equal(
          response.status,
          managerDepartmentRead ? 200 : 403,
          `${role} access to ${endpoint}`
        );
        if (managerDepartmentRead) {
          assert.match(lastDepartmentQuery.sql, /WHERE d\.school_id = \? OR d\.school_id IS NULL/);
          assert.deepEqual(lastDepartmentQuery.params, [3]);
        }
      }
    }

    systemUser = {
      id: 21,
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
      permissions: '[]',
      school_name: '',
    };

    for (const endpoint of endpoints) {
      const response = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
        headers: { Authorization: `Bearer ${systemToken(systemUser.id)}` },
      });
      assert.equal(response.status, 200, `Administrator access to ${endpoint}`);
    }
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('system user creation rejects passwords that bcrypt would truncate', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  systemUser = {
    id: 22,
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
    permissions: '[]',
    school_name: '',
  };

  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/users`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${systemToken(systemUser.id)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        full_name: 'New Account',
        username: 'new.account',
        email: 'new.account@example.test',
        password: 'é'.repeat(37),
        role_id: 4,
      }),
    });

    assert.equal(response.status, 422);
    const result = await response.json();
    assert.ok(result.errors.some((error) => error.field === 'password'));
  } finally {
    systemUser = null;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('user transaction routes return a controlled error when connection acquisition fails', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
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
  };
  failConnectionAcquisition = true;

  try {
    const cases = [
      {
        method: 'POST',
        path: '/api/users',
        body: {
          full_name: 'New Account',
          username: 'new.account',
          email: 'new.account@example.test',
          password: 'a-valid-test-password',
          role_id: 1,
        },
      },
      {
        method: 'PUT',
        path: '/api/users/42',
        body: {
          full_name: 'Updated Account',
          username: 'updated.account',
          email: 'updated.account@example.test',
          role_id: 1,
        },
      },
      { method: 'DELETE', path: '/api/users/42' },
    ];

    for (const testCase of cases) {
      const response = await fetch(
        `http://127.0.0.1:${server.address().port}${testCase.path}`,
        {
          method: testCase.method,
          headers: {
            Authorization: `Bearer ${systemToken(systemUser.id)}`,
            'Content-Type': 'application/json',
          },
          ...(testCase.body && { body: JSON.stringify(testCase.body) }),
        }
      );
      assert.equal(response.status, 500, `${testCase.method} ${testCase.path}`);
      assert.equal((await response.json()).success, false);
    }
  } finally {
    failConnectionAcquisition = false;
    systemUser = null;
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

test('employees can list active destination school names for transfers without full school access', async () => {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));

  try {
    const { port } = server.address();
    const unauth = await fetch(`http://127.0.0.1:${port}/api/transfers/schools`);
    assert.equal(unauth.status, 401);

    const empRes = await fetch(`http://127.0.0.1:${port}/api/transfers/schools`, {
      headers: { Authorization: `Bearer ${employeeToken('teacher')}` },
    });
    assert.equal(empRes.status, 200);
    const body = await empRes.json();
    assert.equal(body.success, true);
    assert.deepEqual(body.data, [
      { id: 3, name: 'Test School A' },
      { id: 4, name: 'Test School B' },
    ]);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
