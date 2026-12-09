const ensureMustChangePasswordColumn = async (connection) => {
  const [columns] = await connection.query(
    `SELECT 1
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE()
       AND TABLE_NAME = 'users'
       AND COLUMN_NAME = 'must_change_password'
     LIMIT 1`
  );
  if (columns.length) return false;

  await connection.query(
    'ALTER TABLE users ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0'
  );
  return true;
};

module.exports = { ensureMustChangePasswordColumn };
