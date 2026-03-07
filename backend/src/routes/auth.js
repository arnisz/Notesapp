'use strict';

const router   = require('express').Router();
const db       = require('../config/database');
const { hashPassword, verifyPassword, validatePasswordStrength } = require('../utils/password');
const { generateToken, setAuthCookie, clearAuthCookie, authenticate } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validation');
const { logSecurityEvent }  = require('../utils/securityLog');
const logger = require('../utils/logger');

// ── POST /api/auth/register ───────────────────────────────────
router.post('/register', validate(schemas.register), async (req, res) => {
  const { username, email, password } = req.body;

  // Passwortstärke prüfen
  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    return res.status(400).json({ error: 'Passwort zu schwach', details: strength.errors });
  }

  try {
    // Existenz prüfen
    const [existing] = await db.query(
      'SELECT user_id FROM users WHERE username = ? OR email = ?',
      [username, email]
    );
    if (existing) {
      return res.status(409).json({ error: 'Benutzername oder E-Mail bereits vergeben' });
    }

    const hash = await hashPassword(password);
    await db.query(
      'INSERT INTO users (username, email, password_hash, role, active) VALUES (?, ?, ?, ?, ?)',
      [username, email, hash, 'user', false]
    );

    await logSecurityEvent({
      eventType: 'USER_REGISTERED',
      req,
      details:   { username, email },
    });

    logger.info(`Neuer Benutzer registriert: ${username} – wartet auf Freigabe`);
    return res.status(201).json({
      message: 'Registrierung erfolgreich. Bitte warten Sie auf die Freigabe durch einen Supervisor.',
    });
  } catch (err) {
    logger.error('Registrierungsfehler', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/auth/login ──────────────────────────────────────
router.post('/login', validate(schemas.login), async (req, res) => {
  const { username, password } = req.body;

  try {
    const [user] = await db.query(
      'SELECT user_id, username, email, password_hash, role, active FROM users WHERE username = ?',
      [username]
    );

    // Timing-sicherer Vergleich: auch bei falschem Username Hash-Vergleich durchführen
    const dummyHash = '$2a$12$invalidhashfortimingnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnnn';
    const hashToCheck = user ? user.password_hash : dummyHash;
    const valid = await verifyPassword(password, hashToCheck);

    if (!user || !valid) {
      await logSecurityEvent({
        eventType: 'LOGIN_FAILED',
        req,
        details:   { username, reason: !user ? 'user_not_found' : 'wrong_password' },
      });
      return res.status(401).json({ error: 'Ungültiger Benutzername oder Passwort' });
    }

    if (!user.active) {
      await logSecurityEvent({
        eventType: 'LOGIN_INACTIVE',
        userId:    user.user_id,
        req,
        details:   { username },
      });
      return res.status(403).json({
        error: 'Ihr Konto wurde noch nicht freigegeben oder wurde deaktiviert.',
      });
    }

    // Login-Zeitstempel aktualisieren
    await db.query('UPDATE users SET last_login = NOW() WHERE user_id = ?', [user.user_id]);

    const token = generateToken(user);
    setAuthCookie(res, token);

    // CSRF-Token aus JWT extrahieren und an Client senden
    const jwt = require('jsonwebtoken');
    const decoded = jwt.decode(token);

    await logSecurityEvent({
      eventType: 'LOGIN_SUCCESS',
      userId:    user.user_id,
      req,
      details:   { username },
    });

    return res.json({
      user: {
        user_id:  user.user_id,
        username: user.username,
        email:    user.email,
        role:     user.role,
      },
      csrfToken: decoded.csrf,
    });
  } catch (err) {
    logger.error('Login-Fehler', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/auth/logout ─────────────────────────────────────
router.post('/logout', authenticate, async (req, res) => {
  await logSecurityEvent({
    eventType: 'LOGOUT',
    userId:    req.user.user_id,
    req,
    details:   { username: req.user.username },
  });
  clearAuthCookie(res);
  return res.json({ message: 'Erfolgreich abgemeldet' });
});

// ── GET /api/auth/me ──────────────────────────────────────────
router.get('/me', authenticate, (req, res) => {
  return res.json({
    user: {
      user_id:  req.user.user_id,
      username: req.user.username,
      email:    req.user.email,
      role:     req.user.role,
    },
    csrfToken: req.csrfToken,
  });
});

module.exports = router;
