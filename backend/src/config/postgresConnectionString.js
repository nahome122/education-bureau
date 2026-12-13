const PREVIEW_DATABASE_HOST = 'aws-1-eu-west-1.pooler.supabase.com';
const PLACEHOLDER_PASSWORD = /^(?:\[?(?:your[-_ ]?)?(?:database[-_ ]?)?password\]?|<[^>]+>|(?:change|replace)[-_ ]?me)$/i;

const sanitizeConnectionStringInput = (connectionString) => {
  if (typeof connectionString !== 'string') return '';
  let value = connectionString.trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  return value;
};

const validatePostgresConnectionString = (connectionString) => {
  try {
    const { parse: parseConnectionString } = require('pg-connection-string');
    const url = new URL(connectionString);
    const pgConfig = parseConnectionString(connectionString);
    const username = decodeURIComponent(url.username);
    const password = decodeURIComponent(url.password);

    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !url.hostname ||
      pgConfig.host !== url.hostname ||
      url.hostname !== PREVIEW_DATABASE_HOST ||
      !username ||
      !password ||
      pgConfig.user !== username ||
      pgConfig.password !== password ||
      PLACEHOLDER_PASSWORD.test(pgConfig.password.trim())
    ) {
      throw new Error();
    }

    return connectionString;
  } catch {
    throw new Error('Invalid PostgreSQL connection configuration.');
  }
};

const isPreviewDeployment = (vercelEnv, isVercel) => (
  vercelEnv === 'preview' ||
  (isVercel && !['production', 'development'].includes(vercelEnv))
);

const getPoolConnectionString = (connectionString, vercelEnv, isVercel = false) => {
  const normalized = sanitizeConnectionStringInput(connectionString);
  return isPreviewDeployment(vercelEnv, isVercel)
    ? validatePostgresConnectionString(normalized)
    : normalized;
};

const getPoolConnectionConfig = (connectionString, vercelEnv, ssl, isVercel = false) => {
  const { parse: parseConnectionString } = require('pg-connection-string');
  const normalized = getPoolConnectionString(connectionString, vercelEnv, isVercel);
  try {
    const url = new URL(normalized);
    const parsed = parseConnectionString(normalized);
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      !parsed ||
      !parsed.host ||
      parsed.host !== url.hostname ||
      !parsed.user
    ) {
      throw new Error();
    }
    return {
      ...parsed,
      ssl,
    };
  } catch {
    throw new Error('Invalid PostgreSQL connection configuration.');
  }
};

module.exports = { getPoolConnectionString, getPoolConnectionConfig };
