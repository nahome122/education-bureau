require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const normalizeEnvValue = (value) =>
  typeof value === 'string'
    ? value.replace(/\\r\\n|\\n|\\r/g, '').trim()
    : '';

const bucket = normalizeEnvValue(process.env.SUPABASE_REPORT_BUCKET) || 'school-reports';
const supabaseUrl = normalizeEnvValue(process.env.SUPABASE_URL);
const serviceRoleKey = normalizeEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
const configured = Boolean(supabaseUrl && serviceRoleKey);
if (process.env.NODE_ENV === 'production' && !configured) {
  throw new Error('Production requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY for report storage.');
}

const supabase = configured
  ? createClient(supabaseUrl, serviceRoleKey, {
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
