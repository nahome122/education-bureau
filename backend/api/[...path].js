const app = require('../src/index');
const { testConnection } = require('../src/config/database');

let schemaReadiness;

module.exports = async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    try {
      if (!schemaReadiness) schemaReadiness = testConnection();
      await schemaReadiness;
    } catch (error) {
      schemaReadiness = null;
      console.error('Production schema readiness check failed:', error.message);
      return res.status(503).json({
        success: false,
        message: 'Service is unavailable because the required database schema is not ready.',
      });
    }
  }
  return app(req, res);
};
