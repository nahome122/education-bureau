const fs = require('node:fs');
const path = require('node:path');

const readLegacyDefaultPasswords = () => {
  const mockApiPath = path.join(__dirname, '../../frontend/src/utils/mockApi.js');
  const source = fs.readFileSync(mockApiPath, 'utf8');
  const match = source.match(
    /const DEFAULT_PASSWORDS\s*=\s*import\.meta\.env\.DEV\s*\?\s*\{([\s\S]*?)\}\s*:\s*\{\}/
  );
  if (!match) throw new Error('Legacy development default fixtures are unavailable.');
  return [...new Set([...match[1].matchAll(/:\s*(['"])(.*?)\1/g)].map((entry) => entry[2]))];
};

module.exports = { readLegacyDefaultPasswords };
