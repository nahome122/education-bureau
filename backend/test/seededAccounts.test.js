const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');
const fs = require('node:fs');
const path = require('node:path');
const { getInitialAdmin, provisionInitialAdmin } = require('../src/scripts/setupDb');
const { resetUsers } = require('../src/scripts/resetUsers');
const { isKnownDefaultPassword } = require('../src/utils/defaultCredentials');
const { readLegacyDefaultPasswords } = require('../testSupport/legacyDefaultPasswords');

const schema = fs.readFileSync(
  path.join(__dirname, '../src/config/schema.sql'),
  'utf8'
);

test('fresh schema keeps role setup but does not insert seeded system users', () => {
  assert.match(schema, /INSERT IGNORE INTO roles/i);
  assert.doesNotMatch(schema, /INSERT\s+(?:IGNORE\s+)?INTO\s+users/i);
  assert.doesNotMatch(schema, /Seed: local Administrator account/i);
});

test('known legacy defaults are denied for new initial Administrator credentials', () => {
  const defaults = readLegacyDefaultPasswords();
  assert.ok(defaults.length > 0);
  for (const password of defaults) {
    assert.equal(isKnownDefaultPassword(password), true);
    assert.throws(() => getInitialAdmin({
      INITIAL_ADMIN_NAME: 'Test Operator',
      INITIAL_ADMIN_USERNAME: 'test.operator',
      INITIAL_ADMIN_EMAIL: 'operator@example.test',
      INITIAL_ADMIN_PASSWORD: password,
    }), /Initial Administrator password/);
  }
});

test('initial Administrator configuration requires all operator-supplied values', () => {
  assert.equal(getInitialAdmin({}), null);
  assert.throws(() => getInitialAdmin({
    INITIAL_ADMIN_NAME: 'Test Operator',
  }), /Provide all INITIAL_ADMIN_\*/);
  assert.equal(getInitialAdmin({
    INITIAL_ADMIN_NAME: 'Test Operator',
    INITIAL_ADMIN_USERNAME: 'Test.Operator',
    INITIAL_ADMIN_EMAIL: 'operator@example.test',
    INITIAL_ADMIN_PASSWORD: 'a-unique-operator-password',
  }).username, 'test.operator');
});

test('operator-controlled bootstrap creates only a hashed Administrator account', async () => {
  const queries = [];
  const connection = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('SELECT id FROM roles')) return [[{ id: 1 }], []];
      if (sql.includes('SELECT id FROM users WHERE role_id')) return [[], []];
      if (sql.includes('SELECT user_id FROM account_usernames')) return [[], []];
      if (sql.includes('SELECT id FROM users WHERE LOWER(email)')) return [[], []];
      if (sql.includes('INSERT INTO users')) return [{ insertId: 7 }, []];
      if (sql.includes('INSERT INTO account_usernames')) return [{ affectedRows: 1 }, []];
      throw new Error('Unexpected bootstrap query.');
    },
  };
  const admin = getInitialAdmin({
    INITIAL_ADMIN_NAME: 'Test Operator',
    INITIAL_ADMIN_USERNAME: 'Test.Operator',
    INITIAL_ADMIN_EMAIL: 'operator@example.test',
    INITIAL_ADMIN_PASSWORD: 'a-unique-operator-password',
  });

  await provisionInitialAdmin(connection, admin);

  const insert = queries.find(({ sql }) => sql.includes('INSERT INTO users'));
  assert.match(insert.sql, /must_change_password\)/);
  assert.equal(insert.params[1], 'test.operator');
  assert.equal(await bcrypt.compare(admin.password, insert.params[3]), true);
  assert.equal(queries.some(({ sql }) => sql.includes('INSERT INTO account_usernames')), true);
});

test('retired reset script fails closed without database access', async () => {
  await assert.rejects(resetUsers(), /script is retired/);
});
