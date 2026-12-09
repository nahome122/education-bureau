require('dotenv').config();
const { Pool, types } = require('pg');
const { toPostgresSql } = require('./postgresSql');
const { resolvePostgresSsl } = require('./postgresTls');
const { getCredentialSchemaGaps, assertProductionSchemaReady } = require('./schemaReadiness');
const { getPoolConnectionConfig } = require('./postgresConnectionString');

const databaseUrl = process.env.SUPABASE_DB_URL ||
  (process.env.DATABASE_URL && /^postgres(?:ql)?:\/\//i.test(process.env.DATABASE_URL)
    ? process.env.DATABASE_URL
    : null);

if (!databaseUrl) {
  throw new Error('Set SUPABASE_DB_URL to a PostgreSQL connection string.');
}

const ssl = resolvePostgresSsl(
  process.env.PGSSLMODE,
  process.env.NODE_ENV,
  ['preview', 'production'].includes(process.env.VERCEL_ENV)
    ? process.env.SUPABASE_DB_CA_CERT
    : undefined
);
const poolConnectionConfig = getPoolConnectionConfig(
  databaseUrl,
  process.env.VERCEL_ENV,
  ssl,
  process.env.VERCEL === '1'
);

types.setTypeParser(20, (value) => {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : value;
});
types.setTypeParser(1082, (value) => value);
types.setTypeParser(1114, (value) => value);

const configuredPoolSize = Number.parseInt(process.env.DB_POOL_SIZE || '2', 10);
const connectionLimit = Number.isInteger(configuredPoolSize) && configuredPoolSize > 0
  ? configuredPoolSize
  : 2;
const pgPool = new Pool({
  ...poolConnectionConfig,
  max: connectionLimit,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 10_000,
});

const adaptResult = (result) => {
  if (result.command === 'SELECT' || result.command === 'SHOW') {
    return [result.rows, result.fields];
  }
  const firstRow = result.rows && result.rows[0];
  return [{
    insertId: firstRow && firstRow.id,
    affectedRows: result.rowCount || 0,
    changedRows: result.rowCount || 0,
  }];
};

const queryWith = async (client, sql, params = []) => {
  const result = await client.query(toPostgresSql(sql), params);
  return adaptResult(result);
};

const pool = {
  query: (sql, params = []) => queryWith(pgPool, sql, params),
  getConnection: async () => {
    const client = await pgPool.connect();
    return {
      query: (sql, params = []) => queryWith(client, sql, params),
      beginTransaction: () => client.query('BEGIN'),
      commit: () => client.query('COMMIT'),
      rollback: () => client.query('ROLLBACK'),
      release: () => client.release(),
    };
  },
};

const POSTGRES_ERRORS = {
  '23505': { status: 409, message: 'Duplicate entry — a record with this value already exists.' },
  '23503': { status: 409, message: 'Cannot modify this record because related data uses it.' },
  '23502': { status: 422, message: 'A required database value is missing.' },
  '42703': { status: 500, message: 'Unknown column in database query.' },
  '42P01': { status: 500, message: 'Database table does not exist — apply the Supabase schema.' },
  '28P01': { status: 503, message: 'Database authentication failed — check Supabase connection settings.' },
  '08000': { status: 503, message: 'Database connection failed.' },
  '08006': { status: 503, message: 'Database connection was lost.' },
  '53300': { status: 503, message: 'Database connection limit reached. Use the Supabase pooler.' },
};

const dbError = (error) => {
  const known = POSTGRES_ERRORS[error.code];
  console.error('[POSTGRES ERROR]', error.code || 'unknown', error.message);
  return known || {
    status: error.code && error.code.startsWith('08') ? 503 : 500,
    message: error.message || 'Database error.',
  };
};

const testConnection = async () => {
  const client = await pgPool.connect();
  try {
    await client.query('SELECT 1');
    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = current_schema()
         AND table_name = ANY($1::text[])`,
      [[
        'roles',
        'teachers',
        'staff',
        'schools',
        'users',
        'departments',
        'employee_credentials',
        'account_usernames',
        'auth_rate_limit_buckets',
      ]]
    );
    const { rows: columnRows } = await client.query(
      `SELECT table_name, column_name FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name IN (
           'users', 'employee_credentials', 'account_usernames', 'auth_rate_limit_buckets'
         )`
    );
    const found = rows.map((row) => row.table_name);
    const missing = [
      'roles',
      'teachers',
      'staff',
      'schools',
      'users',
      'departments',
      'employee_credentials',
      'account_usernames',
      'auth_rate_limit_buckets',
    ]
      .filter((table) => !found.includes(table));
    const credentialSchemaGaps = getCredentialSchemaGaps(columnRows);
    assertProductionSchemaReady(missing, credentialSchemaGaps);
    console.log('✅  Supabase PostgreSQL connected successfully');
    if (missing.length || credentialSchemaGaps.length) {
      console.warn(
        '⚠️  Missing required schema:',
        [...missing, ...credentialSchemaGaps].join(', ')
      );
      console.warn('   Apply supabase/schema.sql in the Supabase SQL Editor.');
    } else {
      console.log('✅  All required tables found');
    }
  } finally {
    client.release();
  }
};

module.exports = { pool, testConnection, dbError, connectionLimit, isPostgres: true, toPostgresSql };
