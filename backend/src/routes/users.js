'use strict';

const router   = require('express').Router();
const db       = require('../config/database');
const { authenticate } = require('../middleware/auth');
const { isSupervisor } = require('../middleware/rbac');
const { logSecurityEvent } = require('../utils/securityLog');
const logger = require('../utils/logger');

// Alle Routes erfordern Login + Supervisor-Rolle
router.use(authenticate, isSupervisor);

// ── GET /api/users ────────────────────────────────────────────
// Alle Benutzer auflisten
router.get('/', async (req, res) => {
  try {
    const users = await db.query(
      `SELECT user_id, username, email, role, active, created_at, last_login
       FROM users
       ORDER BY created_at DESC`
    );
    return res.json({ users });
  } catch (err) {
    logger.error('Fehler beim Laden der Benutzer', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── GET /api/users/pending ────────────────────────────────────
// Ausstehende Registrierungen
router.get('/pending', async (req, res) => {
  try {
    const users = await db.query(
      `SELECT user_id, username, email, created_at
       FROM users
       WHERE active = FALSE AND role = 'user'
       ORDER BY created_at ASC`
    );
    return res.json({ users });
  } catch (err) {
    logger.error('Fehler beim Laden der ausstehenden Benutzer', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── PATCH /api/users/:id/approve ─────────────────────────────
// Benutzer freigeben oder ablehnen
router.patch('/:id/approve', async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  const { active } = req.body;

  if (typeof active !== 'boolean') {
    return res.status(400).json({ error: 'Feld "active" muss boolean sein' });
  }

  // Supervisoren dürfen sich nicht selbst deaktivieren
  if (targetId === req.user.user_id && !active) {
    return res.status(400).json({ error: 'Sie können Ihr eigenes Konto nicht deaktivieren' });
  }

  try {
    const [target] = await db.query(
      'SELECT user_id, username, active, role FROM users WHERE user_id = ?',
      [targetId]
    );
    if (!target) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }

    await db.query('UPDATE users SET active = ? WHERE user_id = ?', [active, targetId]);

    await logSecurityEvent({
      eventType: active ? 'USER_APPROVED' : 'USER_REJECTED',
      userId:    req.user.user_id,
      req,
      details:   { targetUserId: targetId, targetUsername: target.username },
    });

    return res.json({
      message: active
        ? `Benutzer "${target.username}" wurde freigegeben`
        : `Benutzer "${target.username}" wurde abgelehnt/deaktiviert`,
    });
  } catch (err) {
    logger.error('Fehler beim Aktualisieren des Benutzerstatus', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── DELETE /api/users/:id ─────────────────────────────────────
// Benutzer löschen
router.delete('/:id', async (req, res) => {
  const targetId = parseInt(req.params.id, 10);

  if (targetId === req.user.user_id) {
    return res.status(400).json({ error: 'Sie können Ihr eigenes Konto nicht löschen' });
  }

  try {
    const [target] = await db.query(
      'SELECT user_id, username, role FROM users WHERE user_id = ?',
      [targetId]
    );
    if (!target) {
      return res.status(404).json({ error: 'Benutzer nicht gefunden' });
    }
    if (target.role === 'supervisor') {
      return res.status(403).json({ error: 'Supervisoren können nicht gelöscht werden' });
    }

    await db.query('DELETE FROM users WHERE user_id = ?', [targetId]);

    await logSecurityEvent({
      eventType: 'USER_DELETED',
      userId:    req.user.user_id,
      req,
      details:   { targetUserId: targetId, targetUsername: target.username },
    });

    return res.json({ message: `Benutzer "${target.username}" wurde gelöscht` });
  } catch (err) {
    logger.error('Fehler beim Löschen des Benutzers', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── GET /api/users/:id/topics ─────────────────────────────────
// Themen eines Benutzers einsehen
router.get('/:id/topics', async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  try {
    const topics = await db.query(
      `SELECT t.topic_id, t.topic_text, t.is_active, ut.granted_at
       FROM user_topics ut
       JOIN topics t ON t.topic_id = ut.topic_id
       WHERE ut.user_id = ?
       ORDER BY ut.granted_at DESC`,
      [targetId]
    );
    return res.json({ topics });
  } catch (err) {
    logger.error('Fehler beim Laden der Benutzer-Themen', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

module.exports = router;
