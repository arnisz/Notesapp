'use strict';

const router   = require('express').Router();
const db       = require('../config/database');
const { authenticate }     = require('../middleware/auth');
const { isSupervisor, isUser } = require('../middleware/rbac');
const { validate, schemas } = require('../middleware/validation');
const { logSecurityEvent }  = require('../utils/securityLog');
const logger = require('../utils/logger');

router.use(authenticate);

// ── GET /api/topics ───────────────────────────────────────────
// Für User: nur freigeschaltete, abonnierte Themen
// Für Supervisor: alle Themen
router.get('/', async (req, res) => {
  try {
    let topics;
    if (req.user.role === 'supervisor') {
      topics = await db.query(
        `SELECT t.*, u.username AS creator_name,
                (SELECT COUNT(*) FROM user_topics ut WHERE ut.topic_id = t.topic_id) AS subscriber_count
         FROM topics t
         JOIN users u ON u.user_id = t.created_by
         ORDER BY t.created_at DESC`
      );
    } else {
      topics = await db.query(
        `SELECT t.topic_id, t.topic_text, t.description, t.is_active,
                t.created_at, u.username AS creator_name
         FROM topics t
         JOIN users u ON u.user_id = t.created_by
         JOIN user_topics ut ON ut.topic_id = t.topic_id AND ut.user_id = ?
         WHERE t.is_active = TRUE
         ORDER BY t.topic_text ASC`,
        [req.user.user_id]
      );
    }
    return res.json({ topics });
  } catch (err) {
    logger.error('Fehler beim Laden der Themen', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── GET /api/topics/all ───────────────────────────────────────
// Alle aktiven Themen (für Abonnement-Übersicht des Users)
router.get('/all', isUser, async (req, res) => {
  try {
    const topics = await db.query(
      `SELECT t.topic_id, t.topic_text, t.description, t.created_at,
              u.username AS creator_name,
              IF(ut.user_id IS NOT NULL, TRUE, FALSE) AS subscribed
       FROM topics t
       JOIN users u ON u.user_id = t.created_by
       LEFT JOIN user_topics ut ON ut.topic_id = t.topic_id AND ut.user_id = ?
       WHERE t.is_active = TRUE
       ORDER BY t.topic_text ASC`,
      [req.user.user_id]
    );
    return res.json({ topics });
  } catch (err) {
    logger.error('Fehler beim Laden aller Themen', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/topics ──────────────────────────────────────────
// Neues Thema erstellen / vorschlagen
router.post('/', isUser, validate(schemas.createTopic), async (req, res) => {
  const { topic_text, description } = req.body;

  try {
    // Duplikat prüfen
    const [existing] = await db.query(
      'SELECT topic_id FROM topics WHERE topic_text = ?',
      [topic_text]
    );
    if (existing) {
      return res.status(409).json({ error: 'Ein Thema mit diesem Namen existiert bereits' });
    }

    // Supervisoren können Themen direkt aktivieren, User nicht
    const isActive = req.user.role === 'supervisor';

    const result = await db.query(
      'INSERT INTO topics (topic_text, description, created_by, is_active) VALUES (?, ?, ?, ?)',
      [topic_text, description || null, req.user.user_id, isActive]
    );

    const topicId = result.insertId;

    // Supervisor wird automatisch Abonnent eigener Themen
    if (isActive) {
      await db.query(
        'INSERT IGNORE INTO user_topics (user_id, topic_id, granted_by) VALUES (?, ?, ?)',
        [req.user.user_id, topicId, req.user.user_id]
      );
    }

    logger.info(`Neues Thema erstellt: "${topic_text}" von ${req.user.username}`);
    return res.status(201).json({
      message:  isActive ? 'Thema erstellt und aktiviert' : 'Thema vorgeschlagen – wartet auf Aktivierung',
      topic_id: topicId,
      is_active: isActive,
    });
  } catch (err) {
    logger.error('Fehler beim Erstellen des Themas', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── PATCH /api/topics/:id/activate ───────────────────────────
// Thema aktivieren/deaktivieren (Supervisor only)
router.patch('/:id/activate', isSupervisor, async (req, res) => {
  const topicId = parseInt(req.params.id, 10);
  const { is_active } = req.body;

  if (typeof is_active !== 'boolean') {
    return res.status(400).json({ error: 'Feld "is_active" muss boolean sein' });
  }

  try {
    const [topic] = await db.query(
      'SELECT topic_id, topic_text FROM topics WHERE topic_id = ?',
      [topicId]
    );
    if (!topic) return res.status(404).json({ error: 'Thema nicht gefunden' });

    await db.query('UPDATE topics SET is_active = ? WHERE topic_id = ?', [is_active, topicId]);

    await logSecurityEvent({
      eventType: is_active ? 'TOPIC_ACTIVATED' : 'TOPIC_DEACTIVATED',
      userId:    req.user.user_id,
      req,
      details:   { topicId, topicText: topic.topic_text },
    });

    return res.json({
      message: is_active
        ? `Thema "${topic.topic_text}" wurde aktiviert`
        : `Thema "${topic.topic_text}" wurde deaktiviert`,
    });
  } catch (err) {
    logger.error('Fehler beim Aktivieren des Themas', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/topics/:id/subscribe ───────────────────────────
// Thema abonnieren (User selbst)
router.post('/:id/subscribe', isUser, async (req, res) => {
  const topicId = parseInt(req.params.id, 10);

  try {
    const [topic] = await db.query(
      'SELECT topic_id, topic_text, is_active FROM topics WHERE topic_id = ?',
      [topicId]
    );
    if (!topic) return res.status(404).json({ error: 'Thema nicht gefunden' });
    if (!topic.is_active) return res.status(403).json({ error: 'Thema ist nicht aktiv' });

    // Supervisoren können ohne explizite Freischaltung abonnieren
    if (req.user.role !== 'supervisor') {
      // Prüfen ob Supervisor-Freigabe erforderlich – Standard: ja
      // Hier könnte eine Konfiguration für "offene Themen" eingebaut werden
    }

    await db.query(
      'INSERT IGNORE INTO user_topics (user_id, topic_id, granted_by) VALUES (?, ?, ?)',
      [req.user.user_id, topicId, req.user.user_id]
    );

    return res.json({ message: `Thema "${topic.topic_text}" abonniert` });
  } catch (err) {
    logger.error('Fehler beim Abonnieren', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── DELETE /api/topics/:id/subscribe ─────────────────────────
// Abonnement kündigen
router.delete('/:id/subscribe', isUser, async (req, res) => {
  const topicId = parseInt(req.params.id, 10);
  try {
    await db.query(
      'DELETE FROM user_topics WHERE user_id = ? AND topic_id = ?',
      [req.user.user_id, topicId]
    );
    return res.json({ message: 'Abonnement beendet' });
  } catch (err) {
    logger.error('Fehler beim Kündigen des Abonnements', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/topics/:id/grant ────────────────────────────────
// Benutzer für Thema freischalten (Supervisor only)
router.post('/:id/grant', isSupervisor, async (req, res) => {
  const topicId  = parseInt(req.params.id, 10);
  const { user_id } = req.body;

  if (!user_id || isNaN(user_id)) {
    return res.status(400).json({ error: 'Gültige user_id erforderlich' });
  }

  try {
    const [topic]  = await db.query('SELECT topic_text FROM topics WHERE topic_id = ?', [topicId]);
    const [target] = await db.query('SELECT username FROM users WHERE user_id = ?', [user_id]);

    if (!topic)  return res.status(404).json({ error: 'Thema nicht gefunden' });
    if (!target) return res.status(404).json({ error: 'Benutzer nicht gefunden' });

    await db.query(
      'INSERT IGNORE INTO user_topics (user_id, topic_id, granted_by) VALUES (?, ?, ?)',
      [user_id, topicId, req.user.user_id]
    );

    await logSecurityEvent({
      eventType: 'TOPIC_ACCESS_GRANTED',
      userId:    req.user.user_id,
      req,
      details:   { topicId, targetUserId: user_id, targetUsername: target.username },
    });

    return res.json({
      message: `Benutzer "${target.username}" hat Zugriff auf "${topic.topic_text}" erhalten`,
    });
  } catch (err) {
    logger.error('Fehler beim Freischalten des Themas', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── DELETE /api/topics/:id/grant/:userId ──────────────────────
// Zugriff entziehen (Supervisor only)
router.delete('/:id/grant/:userId', isSupervisor, async (req, res) => {
  const topicId = parseInt(req.params.id, 10);
  const userId  = parseInt(req.params.userId, 10);
  try {
    await db.query(
      'DELETE FROM user_topics WHERE topic_id = ? AND user_id = ?',
      [topicId, userId]
    );
    await logSecurityEvent({
      eventType: 'TOPIC_ACCESS_REVOKED',
      userId:    req.user.user_id,
      req,
      details:   { topicId, targetUserId: userId },
    });
    return res.json({ message: 'Zugriff entzogen' });
  } catch (err) {
    logger.error('Fehler beim Entziehen des Zugriffs', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── GET /api/topics/:id/subscribers ──────────────────────────
// Abonnenten eines Themas (Supervisor only)
router.get('/:id/subscribers', isSupervisor, async (req, res) => {
  const topicId = parseInt(req.params.id, 10);
  try {
    const subscribers = await db.query(
      `SELECT u.user_id, u.username, u.email, ut.granted_at,
              g.username AS granted_by_name
       FROM user_topics ut
       JOIN users u  ON u.user_id  = ut.user_id
       LEFT JOIN users g ON g.user_id = ut.granted_by
       WHERE ut.topic_id = ?
       ORDER BY ut.granted_at ASC`,
      [topicId]
    );
    return res.json({ subscribers });
  } catch (err) {
    logger.error('Fehler beim Laden der Abonnenten', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

module.exports = router;
