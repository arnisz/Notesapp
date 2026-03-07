'use strict';
/**
 * Seed-Script: Erstellt den initialen Supervisor-Account.
 * Nur einmal bei der Erstinstallation ausführen:
 *   node src/utils/seed.js
 */

require('dotenv').config();

const db = require('../config/database');
const { hashPassword, validatePasswordStrength } = require('./password');
const logger = require('./logger');

async function seed() {
  const username = process.env.SUPERVISOR_USERNAME || 'supervisor';
  const email    = process.env.SUPERVISOR_EMAIL    || 'admin@notesapp.local';
  const password = process.env.SUPERVISOR_PASSWORD;

  if (!password) {
    logger.error('SUPERVISOR_PASSWORD in .env nicht gesetzt!');
    process.exit(1);
  }

  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    logger.error('Passwort erfüllt nicht die Mindestanforderungen', { errors: strength.errors });
    process.exit(1);
  }

  try {
    await db.testConnection();

    const [existing] = await db.query(
      'SELECT user_id FROM users WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing) {
      logger.warn(`Supervisor "${username}" existiert bereits – übersprungen`);
      process.exit(0);
    }

    const hash = await hashPassword(password);
    await db.query(
      'INSERT INTO users (username, email, password_hash, role, active) VALUES (?, ?, ?, ?, ?)',
      [username, email, hash, 'supervisor', true]
    );

    logger.info(`✅  Supervisor-Account "${username}" erfolgreich erstellt`);
    logger.info('   Bitte SUPERVISOR_PASSWORD aus der .env entfernen!');
  } catch (err) {
    logger.error('Seed fehlgeschlagen', { error: err.message });
    process.exit(1);
  }

  const pool = db.getPool();
  await pool.end();
}

seed();
