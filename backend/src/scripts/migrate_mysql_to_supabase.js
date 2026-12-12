require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const { Pool } = require('pg');
const { createClient } = require('@supabase/supabase-js');
const { assertNoUnsafeSystemAccounts } = require('../utils/defaultCredentials');

const TABLES = [
  'roles',
  'schools',
  'departments',
  'positions',
  'users',
  'teachers',
  'staff',
  'attendance',
  'login_logs',
  'transfers',
  'employee_transfer_history_clears',
  'school_manager_assignments',
  'school_reports',
  'school_report_events',
];
const REQUIRED_TABLES = ['roles', 'schools', 'departments', 'users', 'teachers', 'staff'];
const identifier = (value) => `"${String(value).replace(/"/g, '""')}"`;
const mysqlIdentifier = (value) => `\`${String(value).replace(/`/g, '``')}\``;

const sourceDatabaseUrl = process.env.MYSQL_URL ||
  (process.env.DATABASE_URL && !/^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL)
    ? process.env.DATABASE_URL
    : null) ||
  process.env.CLEARDB_DATABASE_URL;

const mysqlConfig = sourceDatabaseUrl
  ? (() => {
      const url = new URL(sourceDatabaseUrl);
      return {
        host: url.hostname,
        port: Number.parseInt(url.port || '3306', 10),
        user: decodeURIComponent(url.username),
        password: decodeURIComponent(url.password),
        database: decodeURIComponent(url.pathname.replace(/^\//, '')),
        dateStrings: true,
      };
    })()
  : {
      host: process.env.DB_HOST || 'localhost',
      port: Number.parseInt(process.env.DB_PORT || '3306', 10),
      user: process.env.DB_USER || 'root',
      password: process.env.DB_PASSWORD || '',
      database: process.env.DB_NAME || 'tsms_db',
      dateStrings: true,
    };

const preflightSourceUsers = async (source) => {
  const [users] = await source.query(
    'SELECT password_hash, must_change_password FROM users'
  );
  await assertNoUnsafeSystemAccounts(users);
};

const connectTargetAfterPreflight = async (source, connectTarget) => {
  await preflightSourceUsers(source);
  return connectTarget();
};

const migrate = async () => {
  if (!process.env.SUPABASE_DB_URL) {
    throw new Error('Set SUPABASE_DB_URL in backend/.env before running this migration.');
  }

  const source = await mysql.createConnection(mysqlConfig);
  const target = new Pool({
    connectionString: process.env.SUPABASE_DB_URL,
    max: 1,
    ssl: process.env.PGSSLMODE === 'disable' ? false : true,
  });
  const supabase = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
        auth: { autoRefreshToken: false, persistSession: false },
      })
    : null;

  try {
    const [existingTables] = await source.query(
      'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()'
    );
    const available = new Set(existingTables.map((row) => row.TABLE_NAME));
    const missing = REQUIRED_TABLES.filter((table) => !available.has(table));
    if (missing.length) {
      throw new Error(`The source MySQL database is missing required tables: ${missing.join(', ')}`);
    }
    if (available.has('school_reports') && !supabase) {
      const [[{ attachmentCount }]] = await source.query(
        'SELECT COUNT(*) AS attachmentCount FROM school_reports WHERE attachment_storage_name IS NOT NULL'
      );
      if (Number(attachmentCount) > 0) {
        throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to migrate private report attachments.');
      }
    }

    const client = await connectTargetAfterPreflight(source, () => target.connect());
    const reportRows = [];
    try {
      await client.query('BEGIN');
      await client.query('SET CONSTRAINTS ALL DEFERRED');

      for (const table of TABLES) {
        if (!available.has(table)) {
          console.log(`Skipping absent optional table: ${table}`);
          continue;
        }

        const [rows] = await source.query(`SELECT * FROM ${mysqlIdentifier(table)}`);
        if (!rows.length) {
          console.log(`${table}: 0 rows`);
          continue;
        }

        const columns = Object.keys(rows[0]);
        const batchSize = Math.max(1, Math.floor(60000 / columns.length));
        let copied = 0;
        for (let start = 0; start < rows.length; start += batchSize) {
          const batch = rows.slice(start, start + batchSize);
          const values = [];
          const placeholders = batch.map((row, rowIndex) => {
            const rowValues = columns.map((column) => row[column]);
            values.push(...rowValues);
            return `(${columns.map((_, columnIndex) =>
              `$${rowIndex * columns.length + columnIndex + 1}`
            ).join(', ')})`;
          });
          const conflict = columns.includes('id')
            ? 'ON CONFLICT (id) DO NOTHING'
            : 'ON CONFLICT DO NOTHING';
          const result = await client.query(
            `INSERT INTO ${identifier(table)} (${columns.map(identifier).join(', ')})
             VALUES ${placeholders.join(', ')} ${conflict}`,
            values
          );
          copied += result.rowCount;
        }
        console.log(`${table}: ${copied} of ${rows.length} rows copied`);
        if (table === 'school_reports') {
          reportRows.push(...rows.filter((row) => row.attachment_storage_name)
            .map(({ id, attachment_storage_name, attachment_type }) => ({
              id,
              attachment_storage_name,
              attachment_type,
            })));
        }

        if (columns.includes('id')) {
          const maxId = Number(rows.reduce((maximum, row) =>
            Math.max(maximum, Number(row.id) || 0), 0));
          await client.query(
            `SELECT setval(pg_get_serial_sequence($1, 'id'), $2, $3)`,
            [`public.${table}`, maxId || 1, maxId > 0]
          );
        }
      }

      await client.query(
        `INSERT INTO school_manager_assignments (user_id, school_id, status)
         SELECT u.id, u.school_id, u.status
         FROM users u JOIN roles r ON r.id = u.role_id
         WHERE r.name = 'SchoolManager' AND u.school_id IS NOT NULL
         ON CONFLICT (user_id) DO NOTHING`
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    const reportsWithAttachments = reportRows;
    if (reportsWithAttachments.length) {
      const storage = supabase.storage.from(process.env.SUPABASE_REPORT_BUCKET || 'school-reports');
      const localDirectory = path.resolve(
        process.env.REPORT_UPLOAD_DIR || path.join(__dirname, '../../storage/school-reports')
      );
      for (const report of reportsWithAttachments) {
        const filename = path.basename(report.attachment_storage_name);
        if (filename !== report.attachment_storage_name) {
          throw new Error(`Invalid stored attachment name in report ${report.id}.`);
        }

        const { data: existing, error: existingError } = await storage.download(filename);
        if (existing && !existingError) continue;

        const filePath = path.join(localDirectory, filename);
        if (!fs.existsSync(filePath)) {
          throw new Error(`Attachment file for report ${report.id} is missing from local storage.`);
        }
        const buffer = await fs.promises.readFile(filePath);
        const { error } = await storage.upload(filename, buffer, {
          contentType: report.attachment_type || 'application/octet-stream',
          upsert: false,
        });
        if (error) throw new Error(`Could not migrate report ${report.id} attachment: ${error.message}`);
      }
      console.log(`${reportsWithAttachments.length} report attachments are available in Supabase Storage.`);
    }
  } finally {
    await source.end();
    await target.end();
  }
};

if (require.main === module) {
  migrate().catch((error) => {
    console.error('MySQL to Supabase migration failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { connectTargetAfterPreflight, preflightSourceUsers };
