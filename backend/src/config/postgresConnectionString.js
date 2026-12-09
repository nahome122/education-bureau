const PREVIEW_DATABASE_HOST = 'aws-1-eu-west-1.pooler.supabase.com';
const PLACEHOLDER_PASSWORD = /^(?:\[?(?:your[-_ ]?)?(?:database[-_ ]?)?password\]?|<[^>]+>|(?:change|replace)[-_ ]?me)$/i;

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

const getPoolConnectionString = (connectionString, vercelEnv, isVercel = false) => (
  isPreviewDeployment(vercelEnv, isVercel)
    ? validatePostgresConnectionString(connectionString)
    : connectionString
);

const getPoolConnectionConfig = (connectionString, vercelEnv, ssl, isVercel = false) => {
  if (!isPreviewDeployment(vercelEnv, isVercel)) {
    return { connectionString, ssl };
  }

  const { parse: parseConnectionString } = require('pg-connection-string');
  return {
    ...parseConnectionString(
      getPoolConnectionString(connectionString, vercelEnv, isVercel)
    ),
    ssl,
  };
};

module.exports = { getPoolConnectionString, getPoolConnectionConfig };
