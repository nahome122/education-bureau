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

const getReadinessFailureCategory = (error) => {
  const code = error && typeof error.code === 'string' ? error.code : '';
  const message = error && typeof error.message === 'string' ? error.message : '';

  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    code === 'ERR_TLS_CERT_ALTNAME_INVALID' ||
    /self-signed certificate|certificate.*(verify|trust)/i.test(message)
  ) {
    return 'tls_certificate';
  }
  if (/^(?:ERR_SSL_|ERR_TLS_|CERT_|EPROTO)/.test(code)) {
    return 'tls';
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return 'dns';
  }
  if (/^(?:ECONNREFUSED|ETIMEDOUT|ECONNRESET|ENETUNREACH|EHOSTUNREACH|08)/.test(code)) {
    return 'network';
  }
  if (code === '28P01') {
    return 'authentication';
  }
  if (
    code === '42P01' ||
    code === '42703' ||
    message.startsWith('Production database schema is incomplete')
  ) {
    return 'schema';
  }
  return 'database';
};

module.exports = {
  getCredentialSchemaGaps,
  assertProductionSchemaReady,
  getReadinessFailureCategory,
};
