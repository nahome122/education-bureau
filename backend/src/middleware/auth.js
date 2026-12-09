const jwt = require('jsonwebtoken');
const { pool } = require('../config/database');
const { jwtSecret } = require('../config/jwtSecret');
const employeePermissions = ['dashboard', 'profile', 'id-cards', 'attendance'];

const parsePermissionMatrix = (matrix) => {
  if (matrix == null || typeof matrix === 'object') return matrix;
  try {
    return JSON.parse(matrix);
  } catch {
    return null;
  }
};

// Verify JWT token
const authenticate = async (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ success: false, message: 'Access denied. No token provided.' });
  }

  let decoded;
  try {
    decoded = jwt.verify(authHeader.split(' ')[1], jwtSecret);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired.' });
    }
    return res.status(401).json({ success: false, message: 'Invalid token.' });
  }

  try {
    if (decoded.user_source === 'employee') {
      const employeeType = decoded.employee_type;
      const employeeId = Number(decoded.employee_id);
      if (!['teacher', 'staff'].includes(employeeType) ||
          !Number.isSafeInteger(employeeId) ||
          employeeId < 1 ||
          decoded.id !== `emp_${employeeType}_${employeeId}`) {
        return res.status(401).json({ success: false, message: 'Invalid employee token.' });
      }

      const table = employeeType === 'teacher' ? 'teachers' : 'staff';
      const codeColumn = employeeType === 'teacher' ? 'tid' : 'sid';
      const credentialColumn = employeeType === 'teacher' ? 'teacher_id' : 'staff_id';
      const [employees] = await pool.query(
        `SELECT e.id, e.${codeColumn} AS employee_code, e.name AS full_name,
                c.id AS credential_id, c.username, c.must_change_password,
                e.email, e.phone, e.status, e.school_id, s.name AS school_name
         FROM ${table} e
         LEFT JOIN employee_credentials c ON c.${credentialColumn} = e.id
         LEFT JOIN schools s ON s.id = e.school_id
         WHERE e.id = ? AND e.status = 'Active'`,
        [employeeId]
      );

      if (!employees.length || employees[0].status !== 'Active') {
        return res.status(401).json({ success: false, message: 'Employee not found or deactivated.' });
      }
      if (!employees[0].credential_id) {
        return res.status(401).json({
          success: false,
          message: 'Employee credentials are not provisioned. Contact an Administrator.',
        });
      }

      const employee = employees[0];
      req.user = {
        id: `emp_${employeeType}_${employee.id}`,
        full_name: employee.full_name,
        username: employee.username,
        email: employee.email || '',
        phone: employee.phone || '',
        role_id: null,
        role_name: employeeType === 'teacher' ? 'Teacher' : 'Staff',
        role_label: employeeType === 'teacher' ? 'Teacher' : 'Staff',
        school_id: employee.school_id || null,
        school_name: employee.school_name || '',
        status: employee.status,
        must_change_password: Boolean(employee.must_change_password),
        permissions: employeePermissions,
        permission_matrix: null,
        employee_type: employeeType,
        employee_id: employee.id,
        employee_code: employee.employee_code,
        user_source: 'employee',
      };

      if (req.user.must_change_password) {
        const allowedPaths = [
          '/api/auth/me',
          '/api/auth/change-password',
          '/api/auth/logout',
        ];
        if (!allowedPaths.includes(req.originalUrl.split('?')[0])) {
          return res.status(403).json({
            success: false,
            code: 'PASSWORD_CHANGE_REQUIRED',
            must_change_password: true,
            message: 'Change your temporary password before continuing.',
          });
        }
      }
      return next();
    }

    const [rows] = await pool.query(
      `SELECT u.id, u.full_name, u.username, u.email, u.phone,
              u.role_id, u.permission_matrix, u.school_id, u.department_id, u.status,
              u.must_change_password,
              r.name AS role_name, r.label AS role_label, r.permissions,
              s.name AS school_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN schools s ON s.id = u.school_id
       WHERE u.id = ? AND u.status = 'Active'`,
      [decoded.id]
    );

    if (!rows.length) {
      return res.status(401).json({ success: false, message: 'User not found or deactivated.' });
    }
    if (rows[0].role_name === 'Viewer') {
      return res.status(403).json({ success: false, message: 'The Viewer role has been removed. Contact the Administrator.' });
    }

    req.user = {
      ...rows[0],
      permissions: Array.isArray(rows[0].permissions)
        ? rows[0].permissions
        : JSON.parse(rows[0].permissions || '[]'),
      permission_matrix: parsePermissionMatrix(rows[0].permission_matrix),
    };
    if (req.user.must_change_password) {
      const allowedPaths = [
      '/api/auth/me',
      '/api/auth/change-password',
      '/api/auth/logout',
      ];
      if (!allowedPaths.includes(req.originalUrl.split('?')[0])) {
      return res.status(403).json({
        success: false,
        code: 'PASSWORD_CHANGE_REQUIRED',
        must_change_password: true,
        message: 'Change your temporary password before continuing.',
      });
      }
    }
    return next();
  } catch (err) {
    return next(err);
  }
};

// Role-based access control
const authorize = (...allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  if (!allowedRoles.includes(req.user.role_name)) {
    return res.status(403).json({ success: false, message: '403 Access Denied. You do not have permission.' });
  }
  next();
};

// Permission-based access control
const hasPermission = (permission) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  const perms = req.user.permissions;
  if (perms.includes('*') || perms.includes(permission)) {
    return next();
  }
  return res.status(403).json({ success: false, message: '403 Access Denied.' });
};

module.exports = { authenticate, authorize, hasPermission };
