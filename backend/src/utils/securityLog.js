'use strict';

const db     = require('../config/database');
const logger = require('./logger');

/**
 * Sicherheitsereignis in die DB-Tabelle security_log schreiben.
 * Fehler beim Loggen werden geswallowed (Logging darf die App nicht crashen).
 */
async function logSecurityEvent({ eventType, userId = null, req = null, details = {} }) {
  const ip        = req ? (req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() : null;
  const userAgent = req ? (req.headers['user-agent'] || '').slice(0, 500) : null;

  // Strukturiertes Application-Log
  logger.security(eventType, { userId, ip, details });

  // DB-Eintrag (non-blocking)
  try {
    await db.query(
      `INSERT INTO security_log (event_type, user_id, ip_address, user_agent, details)
       VALUES (?, ?, ?, ?, ?)`,
      [eventType, userId || null, ip, userAgent, JSON.stringify(details)]
    );
  } catch (err) {
    logger.error('Fehler beim Schreiben des Security-Logs', { error: err.message });
  }
}

module.exports = { logSecurityEvent };
