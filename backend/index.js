require('dotenv').config();
const app = require('./src/index');

if (require.main === module) {
  app.startServer().catch((error) => {
    console.error('❌  Server startup failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
