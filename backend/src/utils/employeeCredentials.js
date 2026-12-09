const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { reserveAccountUsername } = require('./accountUsernames');

const employeeTables = {
  teacher: { table: 'teachers', idColumn: 'teacher_id', codeColumn: 'tid' },
  staff: { table: 'staff', idColumn: 'staff_id', codeColumn: 'sid' },
};

const normalizeUsername = (value = '') => value.trim().toLowerCase();

const usernameFromName = (name = '') => {
  const parts = name.trim().toLowerCase().split(/\s+/);
  return parts.length <= 1 ? parts[0] || '' : `${parts[0]}.${parts[parts.length - 1]}`;
};

const generateTemporaryPassword = () =>
  crypto.randomBytes(24).toString('base64url');

const issueEmployeeCredentials = async (connection, employeeType, employeeId, name, preferredUsername) => {
  const employee = employeeTables[employeeType];
  if (!employee) throw new Error('Unsupported employee type.');

  const [[existing]] = await connection.query(
    `SELECT id, username FROM employee_credentials WHERE ${employee.idColumn} = ? FOR UPDATE`,
    [employeeId]
  );
  const [reservedRows] = await connection.query(
    `SELECT username_normalized, teacher_id, staff_id FROM account_usernames`
  );
  const reserved = new Set(
    reservedRows
      .filter((row) => row[employee.idColumn] !== employeeId)
      .map((row) => row.username_normalized)
  );

  const base = (normalizeUsername(preferredUsername || usernameFromName(name)) ||
    `${employeeType}.${employeeId}`).slice(0, 80);
  let username = base;
  let suffix = 0;
  while (reserved.has(username)) {
    suffix += 1;
    const suffixText = `.${employeeType}.${employeeId}${suffix > 1 ? `.${suffix}` : ''}`;
    username = `${base.slice(0, 80 - suffixText.length)}${suffixText}`;
  }

  await reserveAccountUsername(connection, username, employeeType, employeeId);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, 12);
  if (existing) {
    await connection.query(
      `UPDATE employee_credentials
       SET username = ?, password_hash = ?, must_change_password = TRUE, updated_at = NOW()
       WHERE id = ?`,
      [username, passwordHash, existing.id]
    );
  } else {
    await connection.query(
      `INSERT INTO employee_credentials
        (${employee.idColumn}, username, password_hash, must_change_password)
       VALUES (?, ?, ?, TRUE)`,
      [employeeId, username, passwordHash]
    );
  }
  await connection.query(
    `UPDATE ${employee.table} SET custom_username = ? WHERE id = ?`,
    [username, employeeId]
  );

  return { username, temporaryPassword };
};

module.exports = {
  employeeTables,
  generateTemporaryPassword,
  issueEmployeeCredentials,
};
