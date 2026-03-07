'use strict';

const mysql  = require('mysql2/promise');
const logger = require('../utils/logger');

let pool;

function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      host:              process.env.DB_HOST     || 'localhost',
      port:              parseInt(process.env.DB_PORT || '3306', 10),
      user:              process.env.DB_USER,
      password:          process.env.DB_PASSWORD,
      database:          process.env.DB_NAME,
      connectionLimit:   parseInt(process.env.DB_CONNECTION_LIMIT || '10', 10),
      waitForConnections: true,
      queueLimit:        0,
      charset:           'utf8mb4',
      timezone:          '+00:00',
      // Sicherheitseinstellungen
      multipleStatements: false,
      ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
    });

    pool.on('connection', (conn) => {
      logger.debug(`DB Connection #${conn.threadId} hergestellt`);
    });

    logger.info('MariaDB-Verbindungspool initialisiert');
  }
  return pool;
}

/**
 * Führt eine parametrisierte Query aus (schützt vor SQL-Injection).
 * @param {string} sql   - SQL-Statement mit ? als Platzhalter
 * @param {Array}  params - Werte für die Platzhalter
 */
async function query(sql, params = []) {
  const db = getPool();
  try {
    const [rows] = await db.execute(sql, params);
    return rows;
  } catch (err) {
    logger.error('DB Query-Fehler', { sql: sql.slice(0, 120), error: err.message });
    throw err;
  }
}

/**
 * Führt mehrere Queries in einer Transaktion aus.
 * @param {Function} callback - async (conn) => { ... }
 */
async function transaction(callback) {
  const db   = getPool();
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await callback(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function testConnection() {
  try {
    await query('SELECT 1');
    logger.info('Datenbankverbindung erfolgreich getestet');
  } catch (err) {
    logger.error('Datenbankverbindung fehlgeschlagen', { error: err.message });
    throw err;
  }
}

module.exports = { query, transaction, testConnection, getPool };
