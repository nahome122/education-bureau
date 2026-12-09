const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureMustChangePasswordColumn } = require('../src/utils/mysqlSchema');

test('MySQL credential migration checks INFORMATION_SCHEMA before adding the column', async () => {
  const calls = [];
  const connection = {
    query: async (sql) => {
      calls.push(sql);
      if (sql.includes('INFORMATION_SCHEMA.COLUMNS')) return [[], []];
      return [{ affectedRows: 0 }, []];
    },
  };

  const added = await ensureMustChangePasswordColumn(connection);

  assert.equal(added, true);
  assert.equal(calls.length, 2);
  assert.match(calls[0], /TABLE_SCHEMA = DATABASE\(\)/);
  assert.match(calls[1], /^ALTER TABLE users ADD COLUMN must_change_password/);
  assert.doesNotMatch(calls[1], /IF NOT EXISTS/);
});

test('MySQL credential migration leaves an existing column unchanged', async () => {
  const calls = [];
  const connection = {
    query: async (sql) => {
      calls.push(sql);
      return [[{ 1: 1 }], []];
    },
  };

  const added = await ensureMustChangePasswordColumn(connection);

  assert.equal(added, false);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /INFORMATION_SCHEMA\.COLUMNS/);
});
