const test = require('node:test');
const assert = require('node:assert/strict');
const { reserveAccountUsername } = require('../src/utils/accountUsernames');

test('username reservation normalizes and updates the existing account owner', async () => {
  const statements = [];
  const connection = {
    query: async (sql, params = []) => {
      statements.push({ sql, params });
      if (sql.includes('SELECT username_normalized FROM account_usernames WHERE user_id')) {
        return [[{ username_normalized: 'old.name' }], []];
      }
      if (sql.includes('UPDATE account_usernames SET username_normalized')) {
        return [{ affectedRows: 1 }, []];
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  const reserved = await reserveAccountUsername(connection, '  New.Name ', 'system', 4);

  assert.equal(reserved, 'new.name');
  assert.equal(statements[1].params[0], 'new.name');
  assert.equal(statements[1].params[1], 4);
});

test('username reservation leaves cross-account conflicts to the database unique constraint', async () => {
  const conflict = Object.assign(new Error('duplicate username'), { code: '23505' });
  const connection = {
    query: async (sql) => {
      if (sql.includes('SELECT username_normalized FROM account_usernames WHERE teacher_id')) {
        return [[], []];
      }
      if (sql.includes('INSERT INTO account_usernames')) throw conflict;
      throw new Error(`Unexpected query: ${sql}`);
    },
  };

  await assert.rejects(
    reserveAccountUsername(connection, 'manager.name', 'teacher', 9),
    (error) => error === conflict
  );
});
