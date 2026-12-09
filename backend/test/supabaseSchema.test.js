const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const supabaseRoot = path.join(__dirname, '..', '..', 'supabase');
const schemaSql = fs.readFileSync(path.join(supabaseRoot, 'schema.sql'), 'utf8');
const searchPathMigrationSql = fs.readFileSync(
  path.join(supabaseRoot, 'migrations', '20261209210500_fix_update_updated_at_search_path.sql'),
  'utf8'
);

test('Supabase update_updated_at function sets an immutable empty search_path', () => {
  for (const sql of [schemaSql, searchPathMigrationSql]) {
    assert.match(
      sql,
      /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.update_updated_at\(\)[\s\S]*?SET\s+search_path\s*=\s*''[\s\S]*?pg_catalog\.now\(\)/i
    );
  }
});

test('all SQL functions in supabase/ declare an explicit search_path', () => {
  const sqlFiles = [
    path.join(supabaseRoot, 'schema.sql'),
    ...fs.readdirSync(path.join(supabaseRoot, 'migrations'))
      .filter((name) => name.endsWith('.sql'))
      .map((name) => path.join(supabaseRoot, 'migrations', name)),
  ];

  for (const filePath of sqlFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    const functionBlocks = content.match(
      /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION[\s\S]*?\$\$[\s\S]*?\$\$/gi
    ) || [];
    for (const block of functionBlocks) {
      assert.match(
        block,
        /\bSET\s+search_path\s*=\s*(?:''|pg_catalog\b)/i,
        `Function missing explicit search_path in ${path.basename(filePath)}`
      );
    }
  }
});
