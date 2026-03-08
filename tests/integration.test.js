'use strict';

/**
 * Integrationstests für NotesApp
 * Voraussetzung: Testdatenbank läuft (TEST_DB_* Umgebungsvariablen)
 * Ausführen: npm test
 */

process.env.NODE_ENV       = 'test';
process.env.JWT_SECRET     = 'test-secret-minimum-64-chars-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx';
process.env.PASSWORD_PEPPER = 'test-pepper';
process.env.BCRYPT_ROUNDS  = '4';  // Niedrig für schnelle Tests
process.env.DB_HOST        = process.env.TEST_DB_HOST     || 'localhost';
process.env.DB_USER        = process.env.TEST_DB_USER     || 'notesapp';
process.env.DB_PASSWORD    = process.env.TEST_DB_PASSWORD || 'devpassword';
process.env.DB_NAME        = process.env.TEST_DB_NAME     || 'notesapp_test';
process.env.LOG_LEVEL      = 'silent';

const request = require('supertest');
const app     = require('../backend/src/app');
const db      = require('../backend/src/config/database');
const { hashPassword } = require('../backend/src/utils/password');

// ── Test Setup ───────────────────────────────────────────────
let supervisorCookie = '';
let userCookie       = '';
let supervisorCsrf   = '';
let userCsrf         = '';
let testTopicId      = null;
let testEntryId      = null;

beforeAll(async () => {
  // Testdaten anlegen
  const supervisorHash = await hashPassword('Supervisor1!');
  const userHash       = await hashPassword('UserPass1!');

  await db.query('DELETE FROM entries     WHERE 1=1');
  await db.query('DELETE FROM user_topics WHERE 1=1');
  await db.query('DELETE FROM topics      WHERE 1=1');
  await db.query('DELETE FROM users       WHERE username IN (?, ?)', ['test_supervisor', 'test_user']);

  await db.query(
    'INSERT INTO users (username, email, password_hash, role, active) VALUES (?,?,?,?,?)',
    ['test_supervisor', 'supervisor@test.de', supervisorHash, 'supervisor', true]
  );
  await db.query(
    'INSERT INTO users (username, email, password_hash, role, active) VALUES (?,?,?,?,?)',
    ['test_user', 'user@test.de', userHash, 'user', true]
  );
});

afterAll(async () => {
  await db.query('DELETE FROM entries WHERE 1=1');
  await db.query('DELETE FROM user_topics WHERE 1=1');
  await db.query('DELETE FROM topics  WHERE 1=1');
  await db.query('DELETE FROM users   WHERE username IN (?, ?)', ['test_supervisor', 'test_user']);
  const pool = db.getPool();
  await pool.end();
});

// ── Auth Tests ───────────────────────────────────────────────
describe('Auth', () => {
  test('Registrierung mit schwachem Passwort schlägt fehl', async () => {
    const res = await request(app)
      .post('/api/auth/register')
      .send({ username: 'newuser', email: 'new@test.de', password: '1234' });
    expect(res.status).toBe(400);
  });

  test('Login mit falschen Daten schlägt fehl', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'test_supervisor', password: 'WrongPassword1!' });
    expect(res.status).toBe(401);
  });

  test('Supervisor-Login erfolgreich', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'test_supervisor', password: 'Supervisor1!' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('supervisor');
    expect(res.body.csrfToken).toBeTruthy();

    supervisorCsrf   = res.body.csrfToken;
    supervisorCookie = res.headers['set-cookie']
      .find(c => c.startsWith('auth_token='));
  });

  test('User-Login erfolgreich', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'test_user', password: 'UserPass1!' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('user');

    userCsrf   = res.body.csrfToken;
    userCookie = res.headers['set-cookie']
      .find(c => c.startsWith('auth_token='));
  });

  test('GET /me gibt korrekten Benutzer zurück', async () => {
    const res = await request(app)
      .get('/api/auth/me')
      .set('Cookie', supervisorCookie);
    expect(res.status).toBe(200);
    expect(res.body.user.username).toBe('test_supervisor');
  });

  test('Unauthentifizierter Zugriff wird abgelehnt', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
  });
});

// ── Topics Tests ─────────────────────────────────────────────
describe('Topics', () => {
  test('Supervisor kann Thema erstellen (sofort aktiv)', async () => {
    const res = await request(app)
      .post('/api/topics')
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ topic_text: 'Testthema', description: 'Ein Testthema' });
    expect(res.status).toBe(201);
    expect(res.body.is_active).toBe(true);
    testTopicId = res.body.topic_id;
  });

  test('Duplikat-Thema wird abgelehnt', async () => {
    const res = await request(app)
      .post('/api/topics')
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ topic_text: 'Testthema' });
    expect(res.status).toBe(409);
  });

  test('User-Thema ist zunächst inaktiv', async () => {
    const res = await request(app)
      .post('/api/topics')
      .set('Cookie', userCookie)
      .set('X-CSRF-Token', userCsrf)
      .send({ topic_text: 'User-Vorschlag' });
    expect(res.status).toBe(201);
    expect(res.body.is_active).toBe(false);
  });

  test('User kann Thema abonnieren', async () => {
    const res = await request(app)
      .post(`/api/topics/${testTopicId}/subscribe`)
      .set('Cookie', userCookie)
      .set('X-CSRF-Token', userCsrf);
    expect(res.status).toBe(200);
  });

  test('Supervisor sieht alle Themen', async () => {
    const res = await request(app)
      .get('/api/topics')
      .set('Cookie', supervisorCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.topics)).toBe(true);
    expect(res.body.topics.length).toBeGreaterThanOrEqual(1);
  });
});

// ── Entries Tests ─────────────────────────────────────────────
describe('Entries', () => {
  test('User kann Eintrag in abonniertem Thema erstellen', async () => {
    const res = await request(app)
      .post('/api/entries')
      .set('Cookie', userCookie)
      .set('X-CSRF-Token', userCsrf)
      .send({ topic_id: testTopicId, note_text: 'Meine erste Notiz' });
    expect(res.status).toBe(201);
    expect(res.body.entry.note_text).toBe('Meine erste Notiz');
    testEntryId = res.body.entry.entry_id;
  });

  test('Einträge können geladen werden', async () => {
    const res = await request(app)
      .get(`/api/entries?topic_id=${testTopicId}`)
      .set('Cookie', userCookie);
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.entries)).toBe(true);
    expect(res.body.entries.length).toBeGreaterThanOrEqual(1);
  });

  test('Ungültige topic_id mit angehängtem Text wird abgelehnt', async () => {
    const res = await request(app)
      .get(`/api/entries?topic_id=${testTopicId}abc`)
      .set('Cookie', userCookie);
    expect(res.status).toBe(400);
  });

  test('Eintrag kann weich gelöscht werden', async () => {
    const res = await request(app)
      .patch(`/api/entries/${testEntryId}/delete`)
      .set('Cookie', userCookie)
      .set('X-CSRF-Token', userCsrf);
    expect(res.status).toBe(200);
  });

  test('CSRF-Schutz verhindert Request ohne Token', async () => {
    const res = await request(app)
      .post('/api/entries')
      .set('Cookie', userCookie)
      // Kein X-CSRF-Token gesetzt!
      .send({ topic_id: testTopicId, note_text: 'CSRF-Test' });
    expect(res.status).toBe(403);
  });
});

// ── RBAC Tests ────────────────────────────────────────────────
describe('RBAC', () => {
  test('User kann keine Benutzerverwaltung aufrufen', async () => {
    const res = await request(app)
      .get('/api/users')
      .set('Cookie', userCookie);
    expect(res.status).toBe(403);
  });

  test('User kann Themen nicht global aktivieren', async () => {
    const res = await request(app)
      .patch(`/api/topics/${testTopicId}/activate`)
      .set('Cookie', userCookie)
      .set('X-CSRF-Token', userCsrf)
      .send({ is_active: false });
    expect(res.status).toBe(403);
  });

  test('Supervisor kann Benutzer freigeben', async () => {
    const [user] = await db.query(
      'SELECT user_id FROM users WHERE username = ?', ['test_user']
    );
    const res = await request(app)
      .patch(`/api/users/${user.user_id}/approve`)
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ active: true });
    expect(res.status).toBe(200);
  });

  test('User sieht keine Einträge aus deaktivierten Themen', async () => {
    const deactivate = await request(app)
      .patch(`/api/topics/${testTopicId}/activate`)
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ is_active: false });
    expect(deactivate.status).toBe(200);

    const denied = await request(app)
      .get(`/api/entries?topic_id=${testTopicId}`)
      .set('Cookie', userCookie);
    expect(denied.status).toBe(403);

    const activate = await request(app)
      .patch(`/api/topics/${testTopicId}/activate`)
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ is_active: true });
    expect(activate.status).toBe(200);
  });
});

// ── Security Tests ────────────────────────────────────────────
describe('Security', () => {
  test('SQL-Injection wird durch Parameterisierung verhindert', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: "' OR '1'='1", password: "anything" });
    expect(res.status).toBe(401);
  });

  test('Leeres Passwort wird abgelehnt', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ username: 'test_supervisor', password: '' });
    expect(res.status).toBe(400);
  });

  test('XSS-Nutzlast im Notiztext wird gespeichert, nicht ausgeführt', async () => {
    const xss = '<script>alert(1)</script>';
    const res  = await request(app)
      .post('/api/entries')
      .set('Cookie', supervisorCookie)
      .set('X-CSRF-Token', supervisorCsrf)
      .send({ topic_id: testTopicId, note_text: xss });
    // Gespeichert (Escaping im Frontend, nicht API)
    expect(res.status).toBe(201);
    expect(res.body.entry.note_text).toBe(xss);
  });
});
