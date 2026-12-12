const router = require('express').Router();
const { pool, dbError } = require('../config/database');
const { configured, getStorage } = require('../config/reportStorage');
const { authenticate, authorize } = require('../middleware/auth');
const {
  CONFIRMATION_PHRASE,
  DEFAULT_TEST_ATTENDANCE_DATE,
  executeStagingE2ECleanup,
  previewStagingE2ECleanup,
} = require('../utils/stagingCleanup');

const ADMIN = 'Administrator';

// GET /api/maintenance/staging-e2e-cleanup (Administrator + Staging Preview only)
router.get('/staging-e2e-cleanup', authenticate, authorize(ADMIN), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const attendanceDate = String(req.query.attendance_date || DEFAULT_TEST_ATTENDANCE_DATE).trim();
  try {
    const data = await previewStagingE2ECleanup({
      pool,
      actorUser: req.user,
      attendanceDate,
    });
    return res.json({
      success: true,
      available: true,
      confirmationPhrase: CONFIRMATION_PHRASE,
      data,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({
        success: false,
        available: false,
        message: err.message,
      });
    }
    const { status, message } = dbError(err);
    return res.status(status).json({ success: false, available: false, message });
  }
});

// POST /api/maintenance/staging-e2e-cleanup (Administrator + Staging Preview + explicit confirmation)
router.post('/staging-e2e-cleanup', authenticate, authorize(ADMIN), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const attendanceDate = String(req.body?.attendance_date || DEFAULT_TEST_ATTENDANCE_DATE).trim();
  const confirmed = req.body?.confirm === true;
  const confirmationText = String(req.body?.confirmation_text || '').trim();

  if (!confirmed || confirmationText !== CONFIRMATION_PHRASE) {
    return res.status(422).json({
      success: false,
      message: `Explicit confirmation is required: confirm=true and confirmation_text="${CONFIRMATION_PHRASE}".`,
    });
  }

  try {
    const data = await executeStagingE2ECleanup({
      pool,
      storage: configured ? getStorage() : null,
      actorUser: req.user,
      attendanceDate,
    });
    return res.json({
      success: true,
      message: 'Staging E2E test records cleaned up.',
      data,
    });
  } catch (err) {
    if (err.status) {
      return res.status(err.status).json({ success: false, message: err.message });
    }
    const { status, message } = dbError(err);
    return res.status(status).json({ success: false, message });
  }
});

module.exports = router;
