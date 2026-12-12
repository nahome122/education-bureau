const bcrypt = require('bcryptjs');

const knownDefaultPasswords = new Set(["Employee@123","password"]);

const isKnownDefaultPassword = (password) =>
  typeof password === 'string' && knownDefaultPasswords.has(password);

const isKnownDefaultPasswordHash = async (passwordHash) => {
  if (typeof passwordHash !== 'string') return false;
  for (const password of knownDefaultPasswords) {
    if (await bcrypt.compare(password, passwordHash)) return true;
  }
  return false;
};

const isPasswordChangePending = (value) =>
  value === true || value === 1 || value === '1';

const assertNoUnsafeSystemAccounts = async (users) => {
  for (const user of users) {
    if (isPasswordChangePending(user.must_change_password) ||
        await isKnownDefaultPasswordHash(user.password_hash)) {
      throw new Error(
        'Migration blocked: resolve default or password-change-pending system credentials before migrating.'
      );
    }
  }
};

module.exports = {
  assertNoUnsafeSystemAccounts,
  isKnownDefaultPassword,
  isKnownDefaultPasswordHash,
};
