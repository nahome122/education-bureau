/**
 * Create the database schema and optionally provision the first Administrator
 * from operator-supplied environment variables.
 * Usage: npm run db:setup (from the backend directory)
 */
require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const fs    = require('fs');
const path  = require('path');
const {
  isKnownDefaultPassword,
} = require('../utils/defaultCredentials');
const { normalizeAccountUsername } = require('../utils/accountUsernames');

const initialAdminFields = [
  'INITIAL_ADMIN_NAME',
  'INITIAL_ADMIN_USERNAME',
  'INITIAL_ADMIN_EMAIL',
  'INITIAL_ADMIN_PASSWORD',
];

const getInitialAdmin = (env) => {
  const provided = initialAdminFields.filter((field) => env[field]);
  if (!provided.length) return null;
  if (provided.length !== initialAdminFields.length) {
    throw new Error('Provide all INITIAL_ADMIN_* values to provision the first Administrator.');
  }

  const admin = {
    fullName: env.INITIAL_ADMIN_NAME.trim(),
    username: normalizeAccountUsername(env.INITIAL_ADMIN_USERNAME),
    email: env.INITIAL_ADMIN_EMAIL.trim(),
    password: env.INITIAL_ADMIN_PASSWORD,
  };
  if (!admin.fullName || admin.username.length < 3 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(admin.email)) {
    throw new Error('Initial Administrator details are invalid.');
  }
  if (admin.password.length < 16 || Buffer.byteLength(admin.password, 'utf8') > 72 ||
      isKnownDefaultPassword(admin.password)) {
    throw new Error('Initial Administrator password must be unique, at least 16 characters, and at most 72 UTF-8 bytes.');
  }
  return admin;
};

const provisionInitialAdmin = async (connection, admin) => {
  const [[role]] = await connection.query(
    'SELECT id FROM roles WHERE name = ? FOR UPDATE',
    ['Administrator']
  );
  if (!role) throw new Error('Administrator role is missing from the schema.');

  const [[existingAdmin]] = await connection.query(
    'SELECT id FROM users WHERE role_id = ? LIMIT 1',
    [role.id]
  );
  if (existingAdmin) {
    throw new Error('An Administrator already exists; initial provisioning is only available for an empty system.');
  }
  const [[existingUsername]] = await connection.query(
    'SELECT user_id FROM account_usernames WHERE username_normalized = ?',
    [admin.username]
  );
  const [[existingEmail]] = await connection.query(
    'SELECT id FROM users WHERE LOWER(email) = LOWER(?)',
    [admin.email]
  );
  if (existingUsername || existingEmail) {
    throw new Error('Initial Administrator username or email is already in use.');
  }

  const passwordHash = await bcrypt.hash(admin.password, 12);
  const [result] = await connection.query(
    `INSERT INTO users
       (full_name, username, email, password_hash, role_id, status, must_change_password)
     VALUES (?, ?, ?, ?, ?, 'Active', FALSE)`,
    [admin.fullName, admin.username, admin.email, passwordHash, role.id]
  );
  await connection.query(
    'INSERT INTO account_usernames (username_normalized, user_id) VALUES (?, ?)',
    [admin.username, result.insertId]
  );
};

const setup = async (env = process.env) => {
  const admin = getInitialAdmin(env);
  const conn = await mysql.createConnection({
    host:     env.DB_HOST     || 'localhost',
    port:     parseInt(env.DB_PORT || '3306'),
    user:     env.DB_USER     || 'root',
    password: env.DB_PASSWORD || '',
    multipleStatements: true,
  });

  try {
    console.log('Connected to MySQL.');
    const sql = fs.readFileSync(path.join(__dirname, '../config/schema.sql'), 'utf8');
    await conn.query(sql);
    if (admin) {
      await conn.beginTransaction();
      try {
        await provisionInitialAdmin(conn, admin);
        await conn.commit();
      } catch (error) {
        await conn.rollback();
        throw error;
      }
      console.log('Database schema created and initial Administrator provisioned.');
    } else {
      console.log('Database schema created. No Administrator account was provisioned.');
      console.log('Set all INITIAL_ADMIN_* values in backend/.env with a unique, operator-controlled password, then rerun db:setup.');
    }
  } finally {
    await conn.end();
  }
};

if (require.main === module) {
  setup().catch((err) => {
    console.error('Database setup failed:', err.message);
    process.exitCode = 1;
  });
}

module.exports = { getInitialAdmin, provisionInitialAdmin, setup };
