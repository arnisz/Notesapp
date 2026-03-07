'use strict';

const winston = require('winston');
require('winston-daily-rotate-file');
const path = require('path');

const LOG_DIR   = process.env.LOG_DIR   || './logs';
const LOG_LEVEL = process.env.LOG_LEVEL || 'info';

const { combine, timestamp, errors, json, colorize, printf } = winston.format;

// Konsolen-Format (Entwicklung)
const consoleFormat = printf(({ level, message, timestamp: ts, ...meta }) => {
  const metaStr = Object.keys(meta).length ? ' ' + JSON.stringify(meta) : '';
  return `${ts} [${level}] ${message}${metaStr}`;
});

const transports = [];

// Datei-Transports (Rotation täglich, max 14 Tage)
if (process.env.NODE_ENV !== 'test') {
  transports.push(
    new winston.transports.DailyRotateFile({
      dirname:       LOG_DIR,
      filename:      'app-%DATE%.log',
      datePattern:   'YYYY-MM-DD',
      maxFiles:      '14d',
      maxSize:       '20m',
      level:         LOG_LEVEL,
      format:        combine(timestamp(), errors({ stack: true }), json()),
    }),
    new winston.transports.DailyRotateFile({
      dirname:       LOG_DIR,
      filename:      'security-%DATE%.log',
      datePattern:   'YYYY-MM-DD',
      maxFiles:      '90d',        // Sicherheitslogs 90 Tage aufbewahren
      maxSize:       '50m',
      level:         'warn',
      format:        combine(timestamp(), errors({ stack: true }), json()),
    })
  );
}

// Konsolen-Transport
transports.push(
  new winston.transports.Console({
    level:  process.env.NODE_ENV === 'production' ? 'warn' : 'debug',
    format: combine(
      colorize(),
      timestamp({ format: 'HH:mm:ss' }),
      errors({ stack: true }),
      consoleFormat
    ),
  })
);

const logger = winston.createLogger({
  level:       LOG_LEVEL,
  transports,
  exitOnError: false,
});

/**
 * Sicherheits-relevante Ereignisse separat loggen.
 * Diese Einträge werden zusätzlich in die DB geschrieben (via securityLog).
 */
logger.security = (event, data = {}) => {
  logger.warn(`[SECURITY] ${event}`, data);
};

module.exports = logger;
