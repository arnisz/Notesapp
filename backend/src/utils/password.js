'use strict';

/**
 * Passwort-Sicherheitsmodul
 * ─────────────────────────────────────────────────────────────
 * Implementiert "zweifaches Hashing" gemäß Anforderung:
 *
 *   1. Schritt: SHA-256(password + pepper)  →  preHash
 *              (crypto-Modul, synchron, kein externes Paket)
 *
 *   2. Schritt: bcrypt(preHash, saltRounds) →  finalHash
 *              (bcryptjs, adaptiver Cost-Faktor, integriertes Salting)
 *
 * Vorteile dieser Kombination:
 *  - Pepper schützt vor Datenbank-Dump-Angriffen (kein DB-Wert allein reicht)
 *  - bcrypt schuetzt vor GPU-Bruteforce (adaptive Kosten)
 *  - Salt (in bcrypt integriert) verhindert Rainbow-Tables
 *  - SHA-256 überbrückt die 72-Zeichen-Limitierung von bcrypt
 */

const crypto  = require('crypto');
const bcrypt  = require('bcryptjs');

const PEPPER        = process.env.PASSWORD_PEPPER || 'default-pepper-change-in-production';
const BCRYPT_ROUNDS = parseInt(process.env.BCRYPT_ROUNDS || '12', 10);

/**
 * Erstellt den Pre-Hash via HMAC-SHA256 mit Pepper.
 * HMAC ist sicherer als simples Konkatenieren.
 */
function preHash(plaintext) {
  return crypto
    .createHmac('sha256', PEPPER)
    .update(plaintext)
    .digest('hex');           // 64 Hex-Zeichen → sicher innerhalb bcrypt-Limit
}

/**
 * Erstellt den finalen Passwort-Hash für die Datenbank.
 * @param  {string} plaintext  - Klartext-Passwort
 * @returns {Promise<string>}  - bcrypt-Hash
 */
async function hashPassword(plaintext) {
  const intermediate = preHash(plaintext);
  return bcrypt.hash(intermediate, BCRYPT_ROUNDS);
}

/**
 * Vergleicht ein Klartext-Passwort mit einem gespeicherten Hash.
 * @param  {string} plaintext  - Klartext-Passwort
 * @param  {string} storedHash - bcrypt-Hash aus der DB
 * @returns {Promise<boolean>}
 */
async function verifyPassword(plaintext, storedHash) {
  const intermediate = preHash(plaintext);
  return bcrypt.compare(intermediate, storedHash);
}

/**
 * Prüft ob ein Passwort die Mindestanforderungen erfüllt.
 * Mindestens 8 Zeichen, 1 Großbuchstabe, 1 Zahl, 1 Sonderzeichen.
 */
function validatePasswordStrength(password) {
  const rules = [
    { test: /.{8,}/,            msg: 'Mindestens 8 Zeichen erforderlich' },
    { test: /[A-Z]/,            msg: 'Mindestens ein Großbuchstabe erforderlich' },
    { test: /[a-z]/,            msg: 'Mindestens ein Kleinbuchstabe erforderlich' },
    { test: /\d/,               msg: 'Mindestens eine Zahl erforderlich' },
    { test: /[^A-Za-z0-9]/,     msg: 'Mindestens ein Sonderzeichen erforderlich' },
  ];
  const failures = rules.filter(r => !r.test.test(password)).map(r => r.msg);
  return { valid: failures.length === 0, errors: failures };
}

module.exports = { hashPassword, verifyPassword, validatePasswordStrength };
