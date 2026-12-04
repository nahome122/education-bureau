const validateJwtSecret = (secret) => {
  const value = typeof secret === 'string' ? secret.trim() : '';
  const placeholder = /(?:replace[-_\s]?with|your[-_\s]+|placeholder|change[-_\s]?me|example|sample|dummy|dev[-_\s]?secret)/i;
  const repeatedPlaceholder = /^(.)\1+$/;

  if (value.length < 32 || placeholder.test(value) || repeatedPlaceholder.test(value)) {
    throw new Error('JWT_SECRET must be a non-placeholder value of at least 32 characters.');
  }

  return value;
};

const jwtSecret = validateJwtSecret(process.env.JWT_SECRET);

module.exports = { jwtSecret, validateJwtSecret };
