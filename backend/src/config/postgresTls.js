const resolvePostgresSsl = (sslMode, nodeEnv, rootCertificate) => {
  const disabled = String(sslMode || '').trim().toLowerCase() === 'disable';
  const production = String(nodeEnv || '').trim().toLowerCase() === 'production';

  if (disabled && production) {
    throw new Error('PGSSLMODE=disable is not allowed in production.');
  }

  if (disabled) {
    return false;
  }

  if (typeof rootCertificate === 'string') {
    const normalizedCertificate = rootCertificate
      .replace(/\\r\\n|\\n|\\r|\r\n|\r/g, '\n')
      .trim();
    if (normalizedCertificate) {
      return {
        ca: normalizedCertificate,
        rejectUnauthorized: true,
      };
    }
  }

  return true;
};

module.exports = { resolvePostgresSsl };
