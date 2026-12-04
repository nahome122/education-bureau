const resolvePostgresSsl = (sslMode, nodeEnv) => {
  const disabled = String(sslMode || '').trim().toLowerCase() === 'disable';
  const production = String(nodeEnv || '').trim().toLowerCase() === 'production';

  if (disabled && production) {
    throw new Error('PGSSLMODE=disable is not allowed in production.');
  }

  return !disabled;
};

module.exports = { resolvePostgresSsl };
