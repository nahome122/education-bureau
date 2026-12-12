const router = require('express').Router();
const { pool, dbError } = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { requireSchoolManagerAssignment, schoolIdForRequest } = require('../middleware/schoolScope');
const { employeeTables, issueEmployeeCredentials } = require('../utils/employeeCredentials');
const createDatabaseRateLimiter = require('../middleware/databaseRateLimiter');
const { jwtSecret } = require('../config/jwtSecret');

const resetRateLimit = createDatabaseRateLimiter(pool, jwtSecret, {
  windowMs: 60 * 60 * 1000,
  buckets: (req, ip) => [
    { key: `employee-reset:actor:${req.user.id}:${ip}`, limit: 20 },
    {
      key: `employee-reset:target:${req.user.id}:${req.params.employeeType}:${req.params.id}:${ip}`,
      limit: 5,
    },
  ],
});

router.post(
  '/:employeeType/:id/reset',
  authenticate,
  authorize('Administrator', 'SchoolManager'),
  requireSchoolManagerAssignment,
  resetRateLimit,
  async (req, res) => {
    const employee = employeeTables[req.params.employeeType];
    const employeeId = Number(req.params.id);
    if (!employee || !Number.isSafeInteger(employeeId) || employeeId < 1) {
      return res.status(422).json({ success: false, message: 'Invalid employee identity.' });
    }

    const assignedSchool = schoolIdForRequest(req);
    let connection;
    try {
      connection = await pool.getConnection();
      await connection.beginTransaction();
      const [rows] = await connection.query(
        `SELECT id, name, custom_username, school_id
         FROM ${employee.table}
         WHERE id = ? AND status = 'Active'${assignedSchool ? ' AND school_id = ?' : ''}`,
        [employeeId, ...(assignedSchool ? [assignedSchool] : [])]
      );
      if (!rows.length) {
        await connection.rollback();
        return res.status(404).json({ success: false, message: 'Employee not found in your assigned school.' });
      }

      const credentials = await issueEmployeeCredentials(
        connection,
        req.params.employeeType,
        employeeId,
        rows[0].name,
        rows[0].custom_username
      );
      await connection.commit();
      res.set('Cache-Control', 'no-store');
      return res.json({
        success: true,
        message: 'Temporary employee credentials issued. The employee must change the password at next sign-in.',
        username: credentials.username,
        temporary_password: credentials.temporaryPassword,
      });
    } catch (error) {
      if (connection) {
        try {
          await connection.rollback();
        } catch (rollbackError) {
          console.error('Employee credential reset rollback failed:', rollbackError.message);
        }
      }
      const { status, message } = dbError(error);
      return res.status(status).json({ success: false, message });
    } finally {
      if (connection) connection.release();
    }
  }
);

module.exports = router;
