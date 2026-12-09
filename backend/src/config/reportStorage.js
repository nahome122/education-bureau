require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const bucket = process.env.SUPABASE_REPORT_BUCKET || 'school-reports';
const configured = Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
if (process.env.NODE_ENV === 'production' && !configured) {
  throw new Error('Production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for report storage.');
}

const supabase = configured
  ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null;

const getStorage = () => {
  if (!supabase) {
    throw new Error('Supabase Storage is not configured. Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.');
  }
  return supabase.storage.from(bucket);
};

module.exports = { bucket, configured, getStorage };
