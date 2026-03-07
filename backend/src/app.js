'use strict';

require('dotenv').config();

const express     = require('express');
const helmet      = require('helmet');
const cors        = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit   = require('express-rate-limit');
const logger      = require('./utils/logger');

const authRoutes    = require('./routes/auth');
const usersRoutes   = require('./routes/users');
const topicsRoutes  = require('./routes/topics');
const entriesRoutes = require('./routes/entries');

const app = express();

// ── Sicherheits-Header (Helmet) ───────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc:  ["'self'"],
      scriptSrc:   ["'self'"],
      styleSrc:    ["'self'", "'unsafe-inline'"],   // inline styles für UI
      imgSrc:      ["'self'", 'data:'],
      connectSrc:  ["'self'"],
      fontSrc:     ["'self'"],
      objectSrc:   ["'none'"],
      frameSrc:    ["'none'"],
      baseUri:     ["'self'"],
      formAction:  ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,   // Für kompatibles Frontend
  hsts: {
    maxAge:            31536000,      // 1 Jahr
    includeSubDomains: true,
    preload:           true,
  },
}));

// ── CORS ──────────────────────────────────────────────────────
const allowedOrigin = process.env.ALLOWED_ORIGIN || 'http://localhost:8080';
app.use(cors({
  origin:      allowedOrigin,
  credentials: true,                  // Cookies mitschicken
  methods:     ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
}));

// ── Request-Parsing ───────────────────────────────────────────
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: false, limit: '512kb' }));
app.use(cookieParser());

// ── Proxy-Trust (für Nginx) ───────────────────────────────────
app.set('trust proxy', 1);

// ── Rate Limiting ─────────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000', 10),  // 15 Min
  max:      parseInt(process.env.RATE_LIMIT_MAX        || '100',   10),
  standardHeaders: true,
  legacyHeaders:   false,
  message: { error: 'Zu viele Anfragen. Bitte warten Sie.' },
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,          // 15 Min
  max:      parseInt(process.env.AUTH_RATE_LIMIT_MAX || '10', 10),
  message:  { error: 'Zu viele Anmeldeversuche. Bitte warten Sie 15 Minuten.' },
  standardHeaders: true,
  legacyHeaders:   false,
});

app.use('/api/', globalLimiter);
app.use('/api/auth/login',    authLimiter);
app.use('/api/auth/register', authLimiter);

// ── Request-Logging ───────────────────────────────────────────
app.use((req, _res, next) => {
  logger.debug(`${req.method} ${req.path}`, {
    ip: req.ip,
    ua: req.headers['user-agent']?.slice(0, 80),
  });
  next();
});

// ── API-Routes ────────────────────────────────────────────────
app.use('/api/auth',    authRoutes);
app.use('/api/users',   usersRoutes);
app.use('/api/topics',  topicsRoutes);
app.use('/api/entries', entriesRoutes);

// ── Health-Check ──────────────────────────────────────────────
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ── 404 Handler ───────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: 'Nicht gefunden' });
});

// ── Error Handler ─────────────────────────────────────────────
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  logger.error('Unbehandelter Fehler', {
    error:  err.message,
    stack:  err.stack,
    path:   req.path,
    method: req.method,
  });

  // Keine internen Details an den Client
  res.status(err.status || 500).json({
    error: process.env.NODE_ENV === 'production'
      ? 'Interner Serverfehler'
      : err.message,
  });
});

module.exports = app;
