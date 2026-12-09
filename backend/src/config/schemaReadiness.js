const requiredCredentialColumns = {
  employee_credentials: [
    'id',
    'teacher_id',
    'staff_id',
    'username',
    'password_hash',
    'must_change_password',
    'created_at',
    'updated_at',
  ],
  account_usernames: [
    'username_normalized',
    'user_id',
    'teacher_id',
    'staff_id',
  ],
  auth_rate_limit_buckets: ['bucket_key', 'hit_count', 'expires_at'],
  users: ['must_change_password'],
};

const getCredentialSchemaGaps = (columns) => {
  const found = new Set(columns.map(({ table_name, column_name }) => `${table_name}.${column_name}`));
  return Object.entries(requiredCredentialColumns).flatMap(([table, required]) =>
    required
      .filter((column) => !found.has(`${table}.${column}`))
      .map((column) => `${table}.${column}`)
  );
};

const assertProductionSchemaReady = (missingTables, missingCredentialColumns) => {
  const missing = [...missingTables, ...missingCredentialColumns];
  if (process.env.NODE_ENV === 'production' && missing.length) {
    throw new Error(
      `Production database schema is incomplete (${missing.join(', ')}). Apply the required schema migration before deployment.`
    );
  }
  return missing;
};

module.exports = { getCredentialSchemaGaps, assertProductionSchemaReady };
