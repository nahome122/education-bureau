const NETWORK_FAILURE_CODES = new Set([
  'ERR_NETWORK',
  'ECONNABORTED',
  'ECONNREFUSED',
  'ENOTFOUND',
  'ETIMEDOUT',
]);

export const shouldUseMockFallback = (error, isDevelopment) =>
  Boolean(
    isDevelopment &&
    !error.response?.status &&
    NETWORK_FAILURE_CODES.has(error.code)
  );
