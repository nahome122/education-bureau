require('dotenv').config({ path: require('path').join(__dirname, '../../.env') });
const mysql = require('mysql2/promise');
const { ensureMustChangePasswordColumn } = require('../utils/mysqlSchema');

async function migrate() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number.parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'tsms_db',
  });

  try {
    await ensureMustChangePasswordColumn(connection);
    await connection.query(
      `UPDATE users SET must_change_password = 1
       WHERE LOWER(username) IN ('belete.guta', 'schoolmanager', 'attendanceofficer', 'nahom.eshetu')`
    );
    await connection.query(`
      CREATE TABLE IF NOT EXISTS employee_credentials (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        teacher_id INT NULL,
        staff_id INT NULL,
        username VARCHAR(80) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        must_change_password TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        UNIQUE KEY employee_credentials_teacher_uq (teacher_id),
        UNIQUE KEY employee_credentials_staff_uq (staff_id),
        UNIQUE KEY employee_credentials_username_uq (username),
        CONSTRAINT employee_credentials_teacher_fk
          FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
        CONSTRAINT employee_credentials_staff_fk
          FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE,
        CONSTRAINT employee_credentials_one_employee CHECK (
          (teacher_id IS NOT NULL AND staff_id IS NULL) OR
          (teacher_id IS NULL AND staff_id IS NOT NULL)
        )
      )
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS account_usernames (
        username_normalized VARCHAR(80) NOT NULL PRIMARY KEY,
        user_id INT NULL UNIQUE,
        teacher_id INT NULL UNIQUE,
        staff_id INT NULL UNIQUE,
        CONSTRAINT account_usernames_normalized_ck CHECK (
          username_normalized = LOWER(TRIM(username_normalized)) AND
          CHAR_LENGTH(username_normalized) BETWEEN 3 AND 80
        ),
        CONSTRAINT account_usernames_one_owner CHECK (
          (user_id IS NOT NULL AND teacher_id IS NULL AND staff_id IS NULL) OR
          (user_id IS NULL AND teacher_id IS NOT NULL AND staff_id IS NULL) OR
          (user_id IS NULL AND teacher_id IS NULL AND staff_id IS NOT NULL)
        ),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE CASCADE,
        FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE
      )
    `);
    await connection.query(`
      CREATE TABLE IF NOT EXISTS auth_rate_limit_buckets (
        bucket_key CHAR(64) NOT NULL PRIMARY KEY,
        hit_count INT NOT NULL,
        expires_at TIMESTAMP NOT NULL,
        KEY auth_rate_limit_expiry_idx (expires_at)
      )
    `);

    const [usernameCollisions] = await connection.query(`
      SELECT username_normalized
      FROM (
        SELECT LOWER(TRIM(username)) AS username_normalized
        FROM users
        WHERE username IS NOT NULL AND TRIM(username) <> ''
        UNION ALL
        SELECT LOWER(TRIM(COALESCE(c.username, t.custom_username)))
        FROM teachers t
        LEFT JOIN employee_credentials c ON c.teacher_id = t.id
        WHERE COALESCE(c.username, t.custom_username) IS NOT NULL
          AND TRIM(COALESCE(c.username, t.custom_username)) <> ''
        UNION ALL
        SELECT LOWER(TRIM(COALESCE(c.username, s.custom_username)))
        FROM staff s
        LEFT JOIN employee_credentials c ON c.staff_id = s.id
        WHERE COALESCE(c.username, s.custom_username) IS NOT NULL
          AND TRIM(COALESCE(c.username, s.custom_username)) <> ''
      ) AS names
      GROUP BY username_normalized
      HAVING COUNT(*) > 1
      LIMIT 1
    `);
    if (usernameCollisions.length) {
      throw new Error(
        `Cannot migrate credentials: username collision for "${usernameCollisions[0].username_normalized}". Resolve it before retrying.`
      );
    }

    const [registryConflicts] = await connection.query(`
      SELECT names.username_normalized
      FROM (
        SELECT LOWER(TRIM(username)) AS username_normalized, 'system' AS owner_type, id AS owner_id
        FROM users
        WHERE username IS NOT NULL AND TRIM(username) <> ''
        UNION ALL
        SELECT LOWER(TRIM(COALESCE(c.username, t.custom_username))), 'teacher', t.id
        FROM teachers t
        LEFT JOIN employee_credentials c ON c.teacher_id = t.id
        WHERE COALESCE(c.username, t.custom_username) IS NOT NULL
          AND TRIM(COALESCE(c.username, t.custom_username)) <> ''
        UNION ALL
        SELECT LOWER(TRIM(COALESCE(c.username, s.custom_username))), 'staff', s.id
        FROM staff s
        LEFT JOIN employee_credentials c ON c.staff_id = s.id
        WHERE COALESCE(c.username, s.custom_username) IS NOT NULL
          AND TRIM(COALESCE(c.username, s.custom_username)) <> ''
      ) AS names
      JOIN account_usernames a ON a.username_normalized = names.username_normalized
      WHERE NOT (
        (names.owner_type = 'system' AND a.user_id = names.owner_id AND a.teacher_id IS NULL AND a.staff_id IS NULL) OR
        (names.owner_type = 'teacher' AND a.teacher_id = names.owner_id AND a.user_id IS NULL AND a.staff_id IS NULL) OR
        (names.owner_type = 'staff' AND a.staff_id = names.owner_id AND a.user_id IS NULL AND a.teacher_id IS NULL)
      )
      LIMIT 1
    `);
    if (registryConflicts.length) {
      throw new Error(
        'Cannot migrate credentials: existing username registry ownership conflicts with account data.'
      );
    }

    await connection.query(`
      INSERT IGNORE INTO account_usernames (username_normalized, user_id)
      SELECT LOWER(TRIM(username)), id
      FROM users
      WHERE username IS NOT NULL AND TRIM(username) <> ''
    `);
    await connection.query(`
      INSERT IGNORE INTO account_usernames (username_normalized, teacher_id)
      SELECT LOWER(TRIM(COALESCE(c.username, t.custom_username))), t.id
      FROM teachers t
      LEFT JOIN employee_credentials c ON c.teacher_id = t.id
      WHERE COALESCE(c.username, t.custom_username) IS NOT NULL
        AND TRIM(COALESCE(c.username, t.custom_username)) <> ''
    `);
    await connection.query(`
      INSERT IGNORE INTO account_usernames (username_normalized, staff_id)
      SELECT LOWER(TRIM(COALESCE(c.username, s.custom_username))), s.id
      FROM staff s
      LEFT JOIN employee_credentials c ON c.staff_id = s.id
      WHERE COALESCE(c.username, s.custom_username) IS NOT NULL
        AND TRIM(COALESCE(c.username, s.custom_username)) <> ''
    `);
    console.log('Employee credential schema migration completed.');
  } catch (error) {
    console.error('Employee credential schema migration failed:', error.message);
    process.exitCode = 1;
  } finally {
    await connection.end();
  }
}

migrate();
