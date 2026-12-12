const crypto = require('node:crypto');
const router = require('express').Router();
const { configured, getStorage } = require('../config/reportStorage');
const { cleanupStalePendingUploads } = require('../utils/pendingReportCleanup');

router.get('/cleanup-pending-uploads', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const secret = process.env.CRON_SECRET;
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    console.error('Pending report cleanup is unavailable: CRON_SECRET is missing or too short.');
    return res.status(503).json({
      success: false,
      message: 'Pending report cleanup is not configured.',
    });
  }

  const expected = Buffer.from(`Bearer ${secret}`, 'utf8');
  const received = Buffer.from(req.get('authorization') || '', 'utf8');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return res.status(401).json({ success: false, message: 'Unauthorized.' });
  }
  if (!configured) {
    return res.status(503).json({
      success: false,
      message: 'Supabase Storage is not configured.',
    });
  }

  try {
    const result = await cleanupStalePendingUploads(getStorage());
    console.info('Pending report cleanup completed:', result);
    return res.json({ success: true, data: result });
  } catch (error) {
    console.error('Pending report cleanup failed:', error.message);
    return res.status(503).json({
      success: false,
      message: 'Pending report cleanup failed.',
    });
  }
});

module.exports = router;
