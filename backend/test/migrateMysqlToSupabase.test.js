const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const { connectTargetAfterPreflight } =
  require('../src/scripts/migrate_mysql_to_supabase');
const { readLegacyDefaultPasswords } = require('../testSupport/legacyDefaultPasswords');

const makeSource = (rows) => ({
  query: async (sql) => {
    assert.equal(sql, 'SELECT password_hash, must_change_password FROM users');
    return [rows, []];
  },
});

test('migration preflight rejects a legacy default hash before target connection', async () => {
  const defaultPassword = readLegacyDefaultPasswords()[0];
  const passwordHash = await bcrypt.hash(defaultPassword, 4);
  let targetConnectionCount = 0;

  await assert.rejects(
    connectTargetAfterPreflight(
      makeSource([{ password_hash: passwordHash, must_change_password: 0 }]),
      async () => {
        targetConnectionCount += 1;
      }
    ),
    { message: 'Migration blocked: resolve default or password-change-pending system credentials before migrating.' }
  );
  assert.equal(targetConnectionCount, 0);
});

test('migration preflight rejects pending system credentials before target connection', async () => {
  let targetConnectionCount = 0;

  await assert.rejects(
    connectTargetAfterPreflight(
      makeSource([{ password_hash: await bcrypt.hash('unique-employee-password', 4), must_change_password: 1 }]),
      async () => {
        targetConnectionCount += 1;
      }
    ),
    /Migration blocked/
  );
  assert.equal(targetConnectionCount, 0);
});

test('migration preflight permits legitimate system credentials', async () => {
  const expectedTarget = { connected: true };
  const target = await connectTargetAfterPreflight(
    makeSource([{
      password_hash: await bcrypt.hash('unique-employee-password', 4),
      must_change_password: 0,
    }]),
    async () => expectedTarget
  );
  assert.equal(target, expectedTarget);
});
