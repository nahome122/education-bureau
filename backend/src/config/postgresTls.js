const crypto = require('node:crypto');

const PEM_BLOCK_PATTERN = /-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g;

const stripMatchingQuotes = (value) => {
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    return value.slice(1, -1).trim();
  }
  return value;
};

const validatePemIfPresent = (normalizedCertificate) => {
  const hasPemMarker =
    normalizedCertificate.includes('-----BEGIN ') ||
    normalizedCertificate.includes('-----END ');
  if (!hasPemMarker) return;

  const beginCount = (normalizedCertificate.match(/-----BEGIN CERTIFICATE-----/g) || []).length;
  const endCount = (normalizedCertificate.match(/-----END CERTIFICATE-----/g) || []).length;
  const blocks = normalizedCertificate.match(PEM_BLOCK_PATTERN) || [];
  if (!blocks.length || blocks.length !== beginCount || beginCount !== endCount) {
    throw new Error('SUPABASE_DB_CA_CERT is not a complete PEM certificate.');
  }

  for (const block of blocks) {
    try {
      // Throws if the base64 body or ASN.1 DER structure is corrupted/truncated.
      new crypto.X509Certificate(block);
    } catch {
      throw new Error('SUPABASE_DB_CA_CERT contains an invalid X.509 PEM certificate.');
    }
  }
};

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
    const normalizedCertificate = stripMatchingQuotes(
      rootCertificate
        .replace(/\\r\\n|\\n|\\r|\r\n|\r/g, '\n')
        .trim()
    )
      .replace(/\\r\\n|\\n|\\r|\r\n|\r/g, '\n')
      .trim();
    if (normalizedCertificate) {
      validatePemIfPresent(normalizedCertificate);
      return {
        ca: normalizedCertificate,
        rejectUnauthorized: true,
      };
    }
  }

  return true;
};

module.exports = { resolvePostgresSsl };
