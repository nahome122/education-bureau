const test = require('node:test');
const assert = require('node:assert/strict');
const { toPostgresSql } = require('../src/config/postgresSql');

test('translates placeholders and MySQL functions without changing quoted question marks', () => {
  const sql = `SELECT DATABASE() AS databaseName, NOW() AS updatedAt, name LIKE ?
    FROM users WHERE id = ? AND note = '?' -- ?
    `;

  assert.equal(
    toPostgresSql(sql),
    `SELECT current_database() AS "databaseName", CURRENT_TIMESTAMP AS "updatedAt", name ILIKE $1
    FROM users WHERE id = $2 AND note = '?' -- ?
    `
  );
});

test('converts backtick identifiers and adds returning IDs to normal inserts', () => {
  assert.equal(
    toPostgresSql('INSERT INTO `users` (`full_name`) VALUES (?)'),
    'INSERT INTO "users" ("full_name") VALUES ($1) RETURNING id'
  );
});

test('does not add an ID return to the composite-key history marker table', () => {
  assert.equal(
    toPostgresSql('INSERT INTO employee_transfer_history_clears VALUES (?, ?, ?);'),
    'INSERT INTO employee_transfer_history_clears VALUES ($1, $2, $3);'
  );
});

test('does not add an ID return to username registry inserts', () => {
  assert.equal(
    toPostgresSql(
      'INSERT INTO account_usernames (username_normalized, teacher_id) VALUES (?, ?)'
    ),
    'INSERT INTO account_usernames (username_normalized, teacher_id) VALUES ($1, $2)'
  );
});
