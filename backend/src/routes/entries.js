'use strict';

const router = require('express').Router();
const db     = require('../config/database');
const { authenticate }      = require('../middleware/auth');
const { isUser, isSupervisor } = require('../middleware/rbac');
const { validate, schemas } = require('../middleware/validation');
const { logSecurityEvent }  = require('../utils/securityLog');
const logger = require('../utils/logger');

router.use(authenticate, isUser);

function parsePositiveIntStrict(rawValue) {
  if (typeof rawValue === 'number') {
    return Number.isInteger(rawValue) && rawValue > 0 ? rawValue : null;
  }

  if (typeof rawValue !== 'string' || !/^\d+$/.test(rawValue)) {
    return null;
  }

  const parsed = Number(rawValue);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

// ── GET /api/entries?topic_id=X&show_deleted=true ────────────
router.get('/', async (req, res) => {
  const topicId     = parsePositiveIntStrict(req.query.topic_id);
  const showDeleted = req.query.show_deleted === 'true';
  const limit      = Math.min(parseInt(req.query.limit  || '100', 10), 500);
  const offset     = Math.max(parseInt(req.query.offset || '0',   10), 0);

  if (!topicId) {
    return res.status(400).json({ error: 'Gültige topic_id erforderlich' });
  }

  try {
    const [topic] = await db.query(
      'SELECT topic_id, is_active FROM topics WHERE topic_id = ?',
      [topicId]
    );

    if (!topic) {
      return res.status(404).json({ error: 'Thema nicht gefunden' });
    }

    // Zugriffsprüfung: Supervisor sieht alles,
    // User nur freigeschaltete UND abonnierte Themen.
    if (req.user.role !== 'supervisor') {
      if (!topic.is_active) {
        return res.status(403).json({ error: 'Kein Zugriff auf dieses Thema' });
      }

      const [access] = await db.query(
        'SELECT 1 FROM user_topics WHERE user_id = ? AND topic_id = ?',
        [req.user.user_id, topicId]
      );
      if (!access) {
        return res.status(403).json({ error: 'Kein Zugriff auf dieses Thema' });
      }
    }

    const entryDeleteFilter = showDeleted ? '' : 'AND e.deleted = FALSE';
    const countDeleteFilter = showDeleted ? '' : 'AND deleted = FALSE';

    const entries = await db.query(
      `SELECT e.entry_id, e.timestamp, e.note_text, e.deleted, e.deleted_at,
              u.username AS author,
              d.username AS deleted_by_name
       FROM entries e
       JOIN users u ON u.user_id = e.user_id
       LEFT JOIN users d ON d.user_id = e.deleted_by
       WHERE e.topic_id = ? ${entryDeleteFilter}
       ORDER BY e.timestamp DESC
       LIMIT ? OFFSET ?`,
      [topicId, limit, offset]
    );

    const [{ total }] = await db.query(
      `SELECT COUNT(*) AS total FROM entries WHERE topic_id = ? ${countDeleteFilter}`,
      [topicId]
    );

    return res.json({ entries, total, limit, offset });
  } catch (err) {
    logger.error('Fehler beim Laden der Einträge', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── POST /api/entries ─────────────────────────────────────────
router.post('/', validate(schemas.createEntry), async (req, res) => {
  const { topic_id, note_text } = req.body;

  try {
    // Thema aktiv?
    const [topic] = await db.query(
      'SELECT topic_id, topic_text, is_active FROM topics WHERE topic_id = ?',
      [topic_id]
    );
    if (!topic) return res.status(404).json({ error: 'Thema nicht gefunden' });
    if (!topic.is_active) return res.status(403).json({ error: 'Thema ist nicht aktiv' });

    // Zugriffsprüfung
    if (req.user.role !== 'supervisor') {
      const [access] = await db.query(
        'SELECT 1 FROM user_topics WHERE user_id = ? AND topic_id = ?',
        [req.user.user_id, topic_id]
      );
      if (!access) return res.status(403).json({ error: 'Kein Zugriff auf dieses Thema' });
    }

    const result = await db.query(
      'INSERT INTO entries (topic_id, user_id, note_text) VALUES (?, ?, ?)',
      [topic_id, req.user.user_id, note_text]
    );

    const [entry] = await db.query(
      `SELECT e.entry_id, e.timestamp, e.note_text, e.deleted, u.username AS author
       FROM entries e JOIN users u ON u.user_id = e.user_id
       WHERE e.entry_id = ?`,
      [result.insertId]
    );

    logger.info(`Neuer Eintrag #${result.insertId} in Thema "${topic.topic_text}"`);
    return res.status(201).json({ entry });
  } catch (err) {
    logger.error('Fehler beim Erstellen des Eintrags', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── PATCH /api/entries/:id/delete ────────────────────────────
// Soft-Delete: Eintrag als gelöscht markieren (durchgestrichen anzeigen)
router.patch('/:id/delete', async (req, res) => {
  const entryId = parseInt(req.params.id, 10);

  try {
    const [entry] = await db.query(
      'SELECT entry_id, user_id, deleted, topic_id FROM entries WHERE entry_id = ?',
      [entryId]
    );
    if (!entry) return res.status(404).json({ error: 'Eintrag nicht gefunden' });
    if (entry.deleted) return res.status(409).json({ error: 'Eintrag bereits gelöscht' });

    // Nur eigene Einträge oder Supervisor
    if (req.user.role !== 'supervisor' && entry.user_id !== req.user.user_id) {
      return res.status(403).json({ error: 'Keine Berechtigung zum Löschen dieses Eintrags' });
    }

    await db.query(
      'UPDATE entries SET deleted = TRUE, deleted_at = NOW(), deleted_by = ? WHERE entry_id = ?',
      [req.user.user_id, entryId]
    );

    await logSecurityEvent({
      eventType: 'ENTRY_SOFT_DELETED',
      userId:    req.user.user_id,
      req,
      details:   { entryId, topicId: entry.topic_id },
    });

    return res.json({ message: 'Eintrag als gelöscht markiert' });
  } catch (err) {
    logger.error('Fehler beim Löschen des Eintrags', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// ── PATCH /api/entries/:id/restore ───────────────────────────
// Eintrag wiederherstellen (Supervisor only)
router.patch('/:id/restore', isSupervisor, async (req, res) => {
  const entryId = parseInt(req.params.id, 10);
  try {
    await db.query(
      'UPDATE entries SET deleted = FALSE, deleted_at = NULL, deleted_by = NULL WHERE entry_id = ?',
      [entryId]
    );
    return res.json({ message: 'Eintrag wiederhergestellt' });
  } catch (err) {
    logger.error('Fehler beim Wiederherstellen des Eintrags', { error: err.message });
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

module.exports = router;
