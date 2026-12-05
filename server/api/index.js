// Vercel entrypoint: the same Express app as src/server.js, run as a Vercel Function.
// Vercel calls this handler per request instead of app.listen(), so the MongoDB
// connection is opened once per warm instance and reused across requests.
const mongoose = require('mongoose');
const env = require('../src/config/env');
const connectDB = require('../src/config/db');
const app = require('../src/app');

let connecting = null;

module.exports = async (req, res) => {
  if (mongoose.connection.readyState !== 1) {
    connecting = connecting || connectDB(env.mongoUri).catch((err) => {
      connecting = null; // let the next request try again
      throw err;
    });
    try {
      await connecting;
    } catch {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ success: false, error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } }));
    }
  }
  return app(req, res);
};
