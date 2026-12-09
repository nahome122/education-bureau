const router = require('express').Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body } = require('express-validator');
const { pool, dbError } = require('../config/database');
const { isKnownDefaultPassword } = require('../utils/defaultCredentials');
const { jwtSecret } = require('../config/jwtSecret');
const { authenticate } = require('../middleware/auth');
const createDatabaseRateLimiter = require('../middleware/databaseRateLimiter');
const validate = require('../middleware/validate');
const { employeeTables } = require('../utils/employeeCredentials');
const {
  normalizeAccountUsername,
  reserveAccountUsername,
} = require('../utils/accountUsernames');

const normalizeUsername = (value = '') => (value || '').trim().toLowerCase();
const loginRateLimit = createDatabaseRateLimiter(pool, jwtSecret, {
  windowMs: 15 * 60 * 1000,
  buckets: (req, ip) => {
    const username = normalizeUsername(String(req.body?.username || '').slice(0, 80)) || 'missing';
    return [
      { key: `login:ip:${ip}`, limit: 20 },
      { key: `login:ip-username:${ip}:${username}`, limit: 5 },
    ];
  },
});
const passwordChangeRateLimit = createDatabaseRateLimiter(pool, jwtSecret, {
  windowMs: 15 * 60 * 1000,
  buckets: (req, ip) => [{
    key: `password-change:${req.user?.user_source === 'employee'
      ? `${req.user.employee_type}:${req.user.employee_id}`
      : `system:${req.user?.id}`}:${ip}`,
    limit: 5,
  }],
});
const usernameChangeRateLimit = createDatabaseRateLimiter(pool, jwtSecret, {
  windowMs: 60 * 60 * 1000,
  buckets: (req, ip) => [{
    key: `username-change:${req.user?.user_source === 'employee'
      ? `${req.user.employee_type}:${req.user.employee_id}`
      : `system:${req.user?.id}`}:${ip}`,
    limit: 3,
  }],
});

const parsePermissionMatrix = (matrix) => {
  if (matrix == null || typeof matrix === 'object') return matrix;
  return JSON.parse(matrix);
};

const buildEmployeeAuthUser = (employee, username) => ({
  id: `emp_${employee.type}_${employee.id}`,
  full_name: employee.name,
  username,
  email: employee.email || '',
  phone: employee.phone || '',
  role_id: null,
  role_name: employee.type === 'teacher' ? 'Teacher' : 'Staff',
  role_label: employee.type === 'teacher' ? 'Teacher' : 'Staff',
  school_id: employee.school_id || null,
  school_name: employee.school_name || '',
  status: employee.status,
  permissions: ['dashboard', 'profile', 'id-cards', 'attendance'],
  employee_type: employee.type,
  employee_id: employee.id,
  employee_code: employee.emp_code,
  must_change_password: Boolean(employee.must_change_password),
  user_source: 'employee',
});

const generateToken = (user) => {
  const permissions = Array.isArray(user.permissions)
    ? user.permissions
    : JSON.parse(user.permissions || '[]');
  const permissionMatrix = parsePermissionMatrix(user.permission_matrix);

  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      role: user.role_name,
      role_name: user.role_name,
      role_label: user.role_label,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      school_id: user.school_id,
      school_name: user.school_name,
      permissions,
      permission_matrix: permissionMatrix,
      status: user.status,
      user_source: user.user_source || 'system',
      employee_type: user.employee_type,
      employee_id: user.employee_id,
      employee_code: user.employee_code,
      must_change_password: Boolean(user.must_change_password),
    },
    jwtSecret,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );
};

// POST /api/auth/login
router.post(
  '/login',
  loginRateLimit,
  [
    body('username').trim().notEmpty().withMessage('Username is required.'),
    body('password').notEmpty().withMessage('Password is required.'),
  ],
  validate,
  async (req, res) => {
    const { username, password } = req.body;
    const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
    const ua = req.headers['user-agent'] || '';

    try {
      const normalizedUsername = normalizeUsername(username);

      // 1. Try system users table first
      const [rows] = await pool.query(
        `SELECT u.*, r.name AS role_name, r.label AS role_label, r.permissions,
                s.name AS school_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN schools s ON s.id = u.school_id
         WHERE LOWER(u.username) = LOWER(?)`,
        [username]
      );

      let user = rows[0];
      let authMode = 'system';

      if (!user) {
        // 2. Find an employee by the username stored with their credential.
        const [teacherRows] = await pool.query(
          `SELECT t.id, t.tid AS emp_code, t.name, t.email, t.phone, t.status,
                  t.school_id, c.username AS custom_username, c.password_hash,
                  c.must_change_password, s.name AS school_name
           FROM teachers t
           LEFT JOIN employee_credentials c ON c.teacher_id = t.id
           LEFT JOIN schools s ON s.id = t.school_id
           WHERE LOWER(c.username) = LOWER(?)`,
          [normalizedUsername]
        );
        const [staffRows] = await pool.query(
          `SELECT t.id, t.sid AS emp_code, t.name, t.email, t.phone, t.status,
                  t.school_id, c.username AS custom_username, c.password_hash,
                  c.must_change_password, s.name AS school_name
           FROM staff t
           LEFT JOIN employee_credentials c ON c.staff_id = t.id
           LEFT JOIN schools s ON s.id = t.school_id
           WHERE LOWER(c.username) = LOWER(?)`,
          [normalizedUsername]
        );

        const employee = teacherRows[0]
          ? { ...teacherRows[0], type: 'teacher' }
          : staffRows[0]
            ? { ...staffRows[0], type: 'staff' }
            : null;

        if (employee) {
          authMode = 'employee';
          user = {
            ...buildEmployeeAuthUser(employee, employee.custom_username),
            password_hash: employee.password_hash,
          };
        }
      }

      // Log attempt
      const logAttempt = async (status) => {
        await pool.query(
          'INSERT INTO login_logs (user_id, username, ip_address, user_agent, status) VALUES (?,?,?,?,?)',
          [user?.id || null, username, ip, ua, status]
        ).catch(() => {});
      };

      if (user?.role_name === 'Viewer') {
        await logAttempt('failed');
        return res.status(403).json({ success: false, message: 'The Viewer role has been removed. Contact the Administrator.' });
      }

      if (!user) {
        await logAttempt('failed');
        return res.status(401).json({ success: false, message: 'Invalid username or password.' });
      }

      if (user.status !== 'Active') {
        await logAttempt('failed');
        return res.status(403).json({ success: false, message: 'Your account is deactivated. Contact the Administrator.' });
      }

      let valid = false;
      if (authMode === 'employee') {
        valid = Boolean(user.password_hash) && await bcrypt.compare(password, user.password_hash);
      } else {
        valid = await bcrypt.compare(password, user.password_hash);
      }

      if (!valid) {
        await logAttempt('failed');
        return res.status(401).json({ success: false, message: 'Invalid username or password.' });
      }

      // Update last login (only for system users — employees have no row in users table)
      if (authMode === 'system') {
        await pool.query('UPDATE users SET last_login = NOW() WHERE id = ?', [user.id]);
      }
      await logAttempt('success');

      const token = generateToken(user);

      const permissions = Array.isArray(user.permissions)
        ? user.permissions
        : JSON.parse(user.permissions || '[]');
      const permissionMatrix = parsePermissionMatrix(user.permission_matrix);

      return res.json({
        success: true,
        token,
        user: {
          id:            user.id,
          full_name:     user.full_name,
          username:      user.username,
          email:         user.email,
          phone:         user.phone,
          role_id:       user.role_id,
          role_name:     user.role_name,
          role_label:    user.role_label,
          school_id:     user.school_id,
          school_name:   user.school_name,
          permissions,
          permission_matrix: permissionMatrix,
          employee_type: user.employee_type,
          employee_id:   user.employee_id,
          employee_code: user.employee_code,
          must_change_password: Boolean(user.must_change_password),
          user_source:   user.user_source || 'system',
        },
      });
    } catch (err) {
      const { status, message } = dbError(err);
      return res.status(status).json({ success: false, message });
    }
  }
);

// GET /api/auth/me
router.get('/me', authenticate, (req, res) => {
  const u = req.user;
  res.json({
    success: true,
    user: {
      id:          u.id,
      full_name:   u.full_name,
      username:    u.username,
      email:       u.email,
      phone:       u.phone,
      role_id:     u.role_id,
      role_name:   u.role_name,
      role_label:  u.role_label,
      school_id:   u.school_id,
      school_name: u.school_name,
      permissions: u.permissions,
      permission_matrix: u.permission_matrix || null,
      must_change_password: Boolean(u.must_change_password),
    },
  });
});

// PUT /api/auth/profile — self-service profile update
router.put(
  '/profile',
  authenticate,
  [
    body('full_name').trim().notEmpty().withMessage('Full name is required.'),
    body('email').optional({ values: 'falsy' }).isEmail().withMessage('Valid email required.'),
    body('phone').optional({ values: 'falsy' }).isString(),
  ],
  validate,
  async (req, res) => {
    const { full_name, phone, email } = req.body;
    try {
      if (req.user.user_source === 'employee') {
        const employee = employeeTables[req.user.employee_type];
        const [result] = await pool.query(
          `UPDATE ${employee.table}
           SET name = ?, phone = ?, email = ?, updated_at = NOW()
           WHERE id = ? AND status = 'Active'`,
          [full_name, phone || null, email || null, req.user.employee_id]
        );
        if (!result.affectedRows) {
          return res.status(404).json({ success: false, message: 'Employee record not found.' });
        }

        const [rows] = await pool.query(
          `SELECT e.id, e.${employee.codeColumn} AS emp_code, e.name, e.email, e.phone,
                  e.status, e.school_id, c.username, c.must_change_password,
                  s.name AS school_name
           FROM ${employee.table} e
           JOIN employee_credentials c ON c.${employee.idColumn} = e.id
           LEFT JOIN schools s ON s.id = e.school_id
           WHERE e.id = ?`,
          [req.user.employee_id]
        );
        const updated = buildEmployeeAuthUser(
          { ...rows[0], type: req.user.employee_type },
          rows[0].username
        );
        return res.json({
          success: true,
          message: 'Profile updated successfully.',
          user: updated,
        });
      }

      await pool.query(
        'UPDATE users SET full_name = ?, phone = ?, email = ?, updated_at = NOW() WHERE id = ?',
        [full_name, phone || null, email || null, req.user.id]
      );

      const [rows] = await pool.query(
        `SELECT u.id, u.full_name, u.username, u.email, u.phone,
                u.role_id, u.permission_matrix, u.school_id, u.department_id, u.status,
                r.name AS role_name, r.label AS role_label, r.permissions,
                s.name AS school_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         LEFT JOIN schools s ON s.id = u.school_id
         WHERE u.id = ?`,
        [req.user.id]
      );

      const updated = rows[0];
      return res.json({
        success: true,
        message: 'Profile updated successfully.',
        user: {
          id:          updated.id,
          full_name:   updated.full_name,
          username:    updated.username,
          email:       updated.email,
          phone:       updated.phone,
          role_id:     updated.role_id,
          role_name:   updated.role_name,
          role_label:  updated.role_label,
          school_id:   updated.school_id,
          school_name: updated.school_name,
          permissions: Array.isArray(updated.permissions)
            ? updated.permissions
            : JSON.parse(updated.permissions || '[]'),
          permission_matrix: typeof updated.permission_matrix === 'string'
            ? JSON.parse(updated.permission_matrix)
            : updated.permission_matrix || null,
        },
      });
    } catch (err) {
      const { status, message } = dbError(err);
      return res.status(status).json({ success: false, message });
    }
  }
);

// POST /api/auth/change-password
router.post(
  '/change-password',
  authenticate,
  passwordChangeRateLimit,
  [
    body('current_password').notEmpty().withMessage('Current password required.'),
    body('new_password')
      .isLength({ min: 8 }).withMessage('New password must be at least 8 characters.'),
    body('new_password').custom((value) =>
      typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= 72
    ).withMessage('New password must be at most 72 UTF-8 bytes.'),
    body('new_password').custom((value) =>
      typeof value === 'string' && !isKnownDefaultPassword(value)
    ).withMessage('Known default passwords cannot be used.'),
  ],
  validate,
  async (req, res) => {
    const { current_password, new_password } = req.body;
    if (new_password === current_password) {
      return res.status(422).json({
        success: false,
        message: 'New password must be different from the current password.',
      });
    }
    try {
      if (req.user.user_source === 'employee') {
        const employee = employeeTables[req.user.employee_type];
        const [[credential]] = await pool.query(
          `SELECT password_hash FROM employee_credentials WHERE ${employee.idColumn} = ?`,
          [req.user.employee_id]
        );
        if (!credential) {
          return res.status(404).json({
            success: false,
            message: 'Employee credentials are not provisioned. Contact an Administrator.',
          });
        }
        const valid = await bcrypt.compare(current_password, credential.password_hash);
        if (!valid) {
          return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
        }
        const hash = await bcrypt.hash(new_password, 12);
        await pool.query(
          `UPDATE employee_credentials
           SET password_hash = ?, must_change_password = FALSE, updated_at = NOW()
           WHERE ${employee.idColumn} = ?`,
          [hash, req.user.employee_id]
        );
        return res.json({ success: true, message: 'Password changed successfully.' });
      }

      const [rows] = await pool.query('SELECT password_hash FROM users WHERE id = ?', [req.user.id]);
      if (!rows.length) return res.status(404).json({ success: false, message: 'User not found.' });

      const valid = await bcrypt.compare(current_password, rows[0].password_hash);
      if (!valid) return res.status(400).json({ success: false, message: 'Current password is incorrect.' });

      const hash = await bcrypt.hash(new_password, 12);
      await pool.query(
        'UPDATE users SET password_hash = ?, must_change_password = FALSE WHERE id = ?',
        [hash, req.user.id]
      );

      return res.json({ success: true, message: 'Password changed successfully.' });
    } catch (err) {
      const { status, message } = dbError(err);
      return res.status(status).json({ success: false, message });
    }
  }
);

// PUT /api/auth/username — change own username
router.put(
  '/username',
  authenticate,
  usernameChangeRateLimit,
  [
    body('new_username')
      .trim()
      .isLength({ min: 3, max: 80 }).withMessage('Username must be 3 to 80 characters.'),
  ],
  validate,
  async (req, res) => {
    const { new_username } = req.body;
    const trimmed = normalizeAccountUsername(new_username);

    try {
      if (req.user.user_source === 'employee') {
        const empType = req.user.employee_type;
        const empId = req.user.employee_id;
        if (!empType || !empId || !employeeTables[empType]) {
          return res.status(400).json({ success: false, message: 'Cannot identify employee account.' });
        }
        const employee = employeeTables[empType];
        const connection = await pool.getConnection();
        let empRows;
        try {
          await connection.beginTransaction();
          const [[credential]] = await connection.query(
            `SELECT id FROM employee_credentials WHERE ${employee.idColumn} = ? FOR UPDATE`,
            [empId]
          );
          if (!credential) {
            await connection.rollback();
            return res.status(409).json({
              success: false,
              message: 'Employee credentials are not provisioned. Contact an Administrator.',
            });
          }
          await reserveAccountUsername(connection, trimmed, empType, Number(empId));
          await connection.query(
            `UPDATE employee_credentials SET username = ?, updated_at = NOW()
             WHERE ${employee.idColumn} = ?`,
            [trimmed, empId]
          );
          await connection.query(
            `UPDATE ${employee.table} SET custom_username = ? WHERE id = ?`,
            [trimmed, empId]
          );
          [empRows] = await connection.query(
            `SELECT t.id, t.${employee.codeColumn} AS emp_code, t.name, t.email, t.phone, t.status,
                    t.school_id, c.username, c.must_change_password, s.name AS school_name
             FROM ${employee.table} t
             JOIN employee_credentials c ON c.${employee.idColumn} = t.id
             LEFT JOIN schools s ON s.id = t.school_id
             WHERE t.id = ?`,
            [empId]
          );
          if (!empRows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Employee record not found.' });
          }
          await connection.commit();
        } catch (error) {
          await connection.rollback();
          throw error;
        } finally {
          connection.release();
        }

        const authUser = buildEmployeeAuthUser(
          { ...empRows[0], type: empType },
          empRows[0].username
        );

        return res.json({
          success: true,
          message: 'Username changed successfully.',
          user: {
            id:            authUser.id,
            full_name:     authUser.full_name,
            username:      authUser.username,
            email:         authUser.email,
            phone:         authUser.phone,
            role_name:     authUser.role_name,
            role_label:    authUser.role_label,
            school_id:     authUser.school_id,
            school_name:   authUser.school_name,
            permissions:   authUser.permissions,
            employee_type: authUser.employee_type,
            employee_id:   authUser.employee_id,
            employee_code: authUser.employee_code,
            must_change_password: authUser.must_change_password,
            user_source:   'employee',
          },
        });
      }

      const connection = await pool.getConnection();
      let rows;
      try {
        await connection.beginTransaction();
        await reserveAccountUsername(connection, trimmed, 'system', Number(req.user.id));
        await connection.query('UPDATE users SET username = ? WHERE id = ?', [trimmed, req.user.id]);
        [rows] = await connection.query(
          `SELECT u.id, u.full_name, u.username, u.email, u.phone,
                  u.role_id, u.school_id, u.department_id, u.status,
                  r.name AS role_name, r.label AS role_label, r.permissions,
                  s.name AS school_name
           FROM users u
           JOIN roles r ON r.id = u.role_id
           LEFT JOIN schools s ON s.id = u.school_id
           WHERE u.id = ?`,
          [req.user.id]
        );
        if (!rows.length) {
          await connection.rollback();
          return res.status(404).json({ success: false, message: 'User not found.' });
        }
        await connection.commit();
      } catch (error) {
        await connection.rollback();
        throw error;
      } finally {
        connection.release();
      }

      const updated = rows[0];
      return res.json({
        success: true,
        message: 'Username changed successfully.',
        user: {
          id:          updated.id,
          full_name:   updated.full_name,
          username:    updated.username,
          email:       updated.email,
          phone:       updated.phone,
          role_id:     updated.role_id,
          role_name:   updated.role_name,
          role_label:  updated.role_label,
          school_id:   updated.school_id,
          school_name: updated.school_name,
          permissions: Array.isArray(updated.permissions)
            ? updated.permissions
            : JSON.parse(updated.permissions || '[]'),
          user_source: 'system',
        },
      });
    } catch (err) {
      const { status, message } = dbError(err);
      return res.status(status).json({ success: false, message });
    }
  }
);

router.post('/logout', authenticate, (req, res) => (
  res.json({ success: true, message: 'Logged out.' })
));

module.exports = router;
