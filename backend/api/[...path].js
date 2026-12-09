const app = require('../src/index');
const { testConnection } = require('../src/config/database');
const { getReadinessFailureCategory } = require('../src/config/schemaReadiness');

let schemaReadiness;

module.exports = async (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    try {
      if (!schemaReadiness) schemaReadiness = testConnection();
      await schemaReadiness;
    } catch (error) {
      schemaReadiness = null;
      console.error(
        'Production database readiness check failed; category:',
        getReadinessFailureCategory(error)
      );
      return res.status(503).json({
        success: false,
        message: 'Service is unavailable because database readiness could not be verified.',
      });
    }
  }
  return app(req, res);
};
