'use strict';

const jwt    = require('jsonwebtoken');
const db     = require('../config/database');
const logger = require('../utils/logger');
const { logSecurityEvent } = require('../utils/securityLog');

const JWT_SECRET     = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '8h';
const IS_PROD        = process.env.NODE_ENV === 'production';

// ── Token generieren ─────────────────────────────────────────
function generateToken(user) {
  const payload = {
    sub:  user.user_id,
    role: user.role,
    csrf: require('crypto').randomBytes(16).toString('hex'),
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN, algorithm: 'HS256' });
}

// ── Cookie setzen ────────────────────────────────────────────
function setAuthCookie(res, token) {
  res.cookie('auth_token', token, {
    httpOnly:  true,           // Kein JS-Zugriff → XSS-Schutz
    secure:    IS_PROD,        // Nur über HTTPS
    sameSite:  'strict',       // CSRF-Schutz (primary defense)
    maxAge:    8 * 60 * 60 * 1000,  // 8h
    path:      '/',
  });
}

// ── Cookie löschen ───────────────────────────────────────────
function clearAuthCookie(res) {
  res.clearCookie('auth_token', { httpOnly: true, secure: IS_PROD, sameSite: 'strict', path: '/' });
}

// ── Middleware: Authentifizierung prüfen ─────────────────────
async function authenticate(req, res, next) {
  const token = req.cookies?.auth_token;

  if (!token) {
    return res.status(401).json({ error: 'Nicht authentifiziert' });
  }

  let decoded;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Sitzung abgelaufen. Bitte neu anmelden.' });
    }
    await logSecurityEvent({ eventType: 'INVALID_TOKEN', req, details: { error: err.message } });
    return res.status(401).json({ error: 'Ungültiger Token' });
  }

  // CSRF-Header-Prüfung für schreibende Methoden (Defense-in-depth)
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const csrfHeader = req.headers['x-csrf-token'];
    if (!csrfHeader || csrfHeader !== decoded.csrf) {
      await logSecurityEvent({
        eventType: 'CSRF_MISMATCH',
        userId: decoded.sub,
        req,
        details: { method: req.method, path: req.path },
      });
      return res.status(403).json({ error: 'CSRF-Validierung fehlgeschlagen' });
    }
  }

  // Benutzer aus DB laden (prüft ob noch aktiv/existiert)
  try {
    const [user] = await db.query(
      'SELECT user_id, username, email, role, active FROM users WHERE user_id = ?',
      [decoded.sub]
    );
    if (!user || !user.active) {
      return res.status(401).json({ error: 'Konto deaktiviert oder nicht gefunden' });
    }
    req.user = user;
    req.csrfToken = decoded.csrf;
    next();
  } catch (err) {
    logger.error('Auth-Middleware DB-Fehler', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
}

// ── Optionale Authentifizierung (kein Fehler wenn nicht angemeldet) ──
async function optionalAuthenticate(req, res, next) {
  const token = req.cookies?.auth_token;
  if (!token) return next();
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
    const [user] = await db.query(
      'SELECT user_id, username, email, role, active FROM users WHERE user_id = ?',
      [decoded.sub]
    );
    if (user && user.active) {
      req.user = user;
      req.csrfToken = decoded.csrf;
    }
  } catch (_) { /* ignore */ }
  next();
}

module.exports = { authenticate, optionalAuthenticate, generateToken, setAuthCookie, clearAuthCookie };
