require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const morgan     = require('morgan');
const rateLimit  = require('express-rate-limit');
const path       = require('path');
const fs         = require('fs');
const { testConnection } = require('./config/database');

const app = express();

const isProd      = process.env.NODE_ENV === 'production';
app.set('trust proxy', isProd ? 1 : false);
// Optional SPA serving when the frontend is built beside the backend.
const clientDist  = path.resolve(__dirname, '../../frontend/dist');

// ─── Security Middleware ──────────────────────────────────────────────────────
app.use(helmet({
  // Allow the SPA to load its own scripts/styles
  contentSecurityPolicy: false,
}));

const defaultClientUrl = isProd ? '' : 'http://localhost:5173';
const allowedOrigins = (process.env.CLIENT_URL || defaultClientUrl)
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);
const corsOptions = {
  origin: (origin, callback) => {
    callback(null, !origin || allowedOrigins.includes(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};
app.use(cors(corsOptions));

// Rate limiting
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 300,
  standardHeaders: true,
  legacyHeaders:   false,
  message: { success: false, message: 'Too many requests. Please try again later.' },
});
app.use(limiter);
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ─── Routes ──────────────────────────────────────────────────────────────────
app.use('/api/auth',        require('./routes/auth'));
app.use('/api/users',       require('./routes/users'));
app.use('/api/permissions', require('./routes/permissions'));
app.use('/api/schools',     require('./routes/schools'));
app.use('/api/teachers',    require('./routes/teachers'));
app.use('/api/staff',       require('./routes/staff'));
app.use('/api/employee-credentials', require('./routes/employeeCredentials'));
app.use('/api/departments', require('./routes/departments'));
app.use('/api/positions',   require('./routes/positions'));
app.use('/api/attendance',  require('./routes/attendance'));
app.use('/api/me',          require('./routes/myAttendance'));
app.use('/api/transfers',   require('./routes/transfers'));
app.use('/api/reports',     require('./routes/reports'));
app.use('/api/school-reports', require('./routes/schoolReports'));
app.use('/api/maintenance', require('./routes/maintenance'));
app.use('/api/maintenance', require('./routes/stagingCleanup'));
app.use('/api/history',      require('./routes/history'));
app.use('/api/settings',     require('./routes/settings'));

// Health check
app.get('/api/health', (req, res) => res.json({ success: true, status: 'ok', timestamp: new Date() }));

// ─── Serve React SPA in production ───────────────────────────────────────────
if (isProd && fs.existsSync(clientDist)) {
  // Serve static assets (JS, CSS, images, etc.)
  app.use(express.static(clientDist, { maxAge: '7d' }));

  // All non-API routes → return index.html so React Router handles them
  app.get('*', (req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
} else {
  // Development or missing dist — keep JSON 404 for API-only mode
  app.use((req, res) => res.status(404).json({ success: false, message: 'Route not found.' }));
}

// Error handler — translates MySQL errors to meaningful JSON responses
app.use((err, req, res, next) => {
  // If it came from a route that already used dbError(), just forward
  if (err.isDbError) {
    return res.status(err.status || 500).json({ success: false, message: err.message });
  }

  // MySQL / DB errors
  const mysqlCodes = {
    'ER_DUP_ENTRY':           { status: 409, message: 'Duplicate entry — record already exists.' },
    'ER_ROW_IS_REFERENCED_2': { status: 409, message: 'Cannot delete — this record is referenced by other data.' },
    'ER_NO_REFERENCED_ROW_2': { status: 400, message: 'Foreign key error — referenced record does not exist.' },
    'ER_BAD_FIELD_ERROR':     { status: 500, message: `Unknown column: ${err.sqlMessage || ''}` },
    'ER_NO_SUCH_TABLE':       { status: 500, message: 'Table does not exist — run migrations.' },
    'ER_ACCESS_DENIED_ERROR': { status: 500, message: 'MySQL access denied — check DB credentials.' },
    'ER_BAD_DB_ERROR':        { status: 500, message: 'Database not found — run setupDb.js.' },
    'ER_PARSE_ERROR':         { status: 500, message: 'SQL syntax error.' },
    'ER_LOCK_WAIT_TIMEOUT':   { status: 503, message: 'Database lock timeout — try again.' },
    'ECONNREFUSED':           { status: 503, message: 'Cannot connect to MySQL — make sure XAMPP is running.' },
    'ETIMEDOUT':              { status: 503, message: 'Database connection timed out.' },
    'PROTOCOL_CONNECTION_LOST': { status: 503, message: 'Database connection lost.' },
    '23505': { status: 409, message: 'Duplicate entry — a record with this value already exists.' },
    '23503': { status: 409, message: 'Cannot modify this record because related data uses it.' },
    '23502': { status: 422, message: 'A required database value is missing.' },
    '42P01': { status: 500, message: 'Database table does not exist — apply the Supabase schema.' },
    '42703': { status: 500, message: 'Unknown column in database query.' },
    '28P01': { status: 503, message: 'Database authentication failed — check Supabase connection settings.' },
    '08000': { status: 503, message: 'Database connection failed.' },
    '08006': { status: 503, message: 'Database connection was lost.' },
    '53300': { status: 503, message: 'Database connection limit reached. Use the Supabase pooler.' },
  };

  const code = err.code || '';
  if (mysqlCodes[code]) {
    console.error(`[DB ERROR] ${code}:`, err.sqlMessage || err.message);
    const { status, message } = mysqlCodes[code];
    return res.status(status).json({ success: false, message, code });
  }

  // JWT errors
  if (err.name === 'JsonWebTokenError')  return res.status(401).json({ success: false, message: 'Invalid token.' });
  if (err.name === 'TokenExpiredError')  return res.status(401).json({ success: false, message: 'Token expired.' });

  // Validation errors (express-validator)
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Invalid JSON in request body.' });
  }

  // Generic fallback
  console.error('[SERVER ERROR]', err.stack || err.message);
  res.status(err.status || 500).json({
    success: false,
    message: err.message || 'Internal server error.',
    ...(process.env.NODE_ENV !== 'production' && { stack: err.stack }),
  });
});

const startServer = async () => {
  await testConnection();
  const port = process.env.PORT || 5000;
  return app.listen(port, '0.0.0.0', () => {
    console.log(`🚀  Server running on http://0.0.0.0:${port}`);
    console.log(`📱  Access from other devices: http://<your-ip>:${port}`);
  });
};

if (require.main === module) {
  startServer().catch((error) => {
    console.error('❌  Server startup failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
module.exports.startServer = startServer;
