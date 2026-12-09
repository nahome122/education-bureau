const router = require('express').Router();
const { pool, dbError } = require('../config/database');
const { authenticate, authorize } = require('../middleware/auth');
const { requireSchoolManagerAssignment, schoolIdForRequest } = require('../middleware/schoolScope');

const ADMIN = 'Administrator';
const MANAGER = 'SchoolManager';

router.get(
  '/',
  authenticate,
  authorize(ADMIN, MANAGER),
  requireSchoolManagerAssignment,
  async (req, res) => {
    try {
      const assignedSchool = schoolIdForRequest(req);
      const [rows] = await pool.query(
        `SELECT d.*, s.name AS school_name FROM departments d LEFT JOIN schools s ON s.id = d.school_id
         ${assignedSchool ? 'WHERE d.school_id = ? OR d.school_id IS NULL' : ''}
         ORDER BY d.name`,
        assignedSchool ? [assignedSchool] : []
      );
      return res.json({ success: true, data: rows });
    } catch (err) {
      const { status, message } = dbError(err);
      return res.status(status).json({ success: false, message });
    }
  }
);

router.post('/', authenticate, authorize(ADMIN), async (req, res) => {
  const { name, head, description, school_id, status, color } = req.body;
  if (!name) return res.status(422).json({ success: false, message: 'Name required.' });
  try {
    const [result] = await pool.query(
      `INSERT INTO departments (name, head, description, school_id, status, color) VALUES (?,?,?,?,?,?)`,
      [name, head || null, description || null, school_id || null, status || 'Active', color || '#2563EB']
    );
    return res.status(201).json({ success: true, message: 'Department created.', id: result.insertId });
  } catch (err) {
    const { status, message } = dbError(err);
    return res.status(status).json({ success: false, message });
  }
});

router.put('/:id', authenticate, authorize(ADMIN), async (req, res) => {
  const { name, head, description, school_id, status, color } = req.body;
  try {
    await pool.query(
      `UPDATE departments SET name=?,head=?,description=?,school_id=?,status=?,color=?,updated_at=NOW() WHERE id=?`,
      [name, head || null, description || null, school_id || null, status, color || '#2563EB', req.params.id]
    );
    return res.json({ success: true, message: 'Department updated.' });
  } catch (err) {
    const { status, message } = dbError(err);
    return res.status(status).json({ success: false, message });
  }
});

router.delete('/:id', authenticate, authorize(ADMIN), async (req, res) => {
  try {
    await pool.query('DELETE FROM departments WHERE id = ?', [req.params.id]);
    return res.json({ success: true, message: 'Department deleted.' });
  } catch (err) {
    const { status, message } = dbError(err);
    return res.status(status).json({ success: false, message });
  }
});

module.exports = router;
