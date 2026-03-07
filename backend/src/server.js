'use strict';

require('dotenv').config();

const app    = require('./app');
const db     = require('./config/database');
const logger = require('./utils/logger');

const PORT = parseInt(process.env.PORT || '3000', 10);

async function start() {
  // Datenbankverbindung testen
  try {
    await db.testConnection();
  } catch (err) {
    logger.error('Datenbankverbindung fehlgeschlagen – Server wird nicht gestartet', {
      error: err.message,
    });
    process.exit(1);
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    logger.info(`NotesApp Backend läuft auf Port ${PORT} [${process.env.NODE_ENV || 'development'}]`);
  });

  // Graceful Shutdown
  const shutdown = async (signal) => {
    logger.info(`Signal ${signal} empfangen – fahre Server herunter...`);
    server.close(async () => {
      try {
        const pool = db.getPool();
        await pool.end();
        logger.info('Datenbankverbindungen geschlossen');
      } catch (_) { /* ignore */ }
      process.exit(0);
    });
    // Force exit nach 10s
    setTimeout(() => process.exit(1), 10000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
  process.on('uncaughtException', (err) => {
    logger.error('Unbehandelte Exception', { error: err.message, stack: err.stack });
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('Unbehandelte Promise-Ablehnung', { reason: String(reason) });
  });
}

start();
