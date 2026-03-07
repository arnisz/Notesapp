/**
 * API-Client für NotesApp
 * Kapselt alle HTTP-Requests und CSRF-Token-Verwaltung.
 */

// CSRF-Token wird im Speicher gehalten (nicht localStorage → XSS-Schutz)
let _csrfToken = null;

const API_BASE = '/api';

function setCsrfToken(token) {
  _csrfToken = token;
}

async function request(method, path, body = null) {
  const headers = { 'Content-Type': 'application/json' };

  // CSRF-Token für schreibende Methoden
  if (_csrfToken && ['POST','PUT','PATCH','DELETE'].includes(method)) {
    headers['X-CSRF-Token'] = _csrfToken;
  }

  const opts = { method, headers, credentials: 'include' };
  if (body !== null) opts.body = JSON.stringify(body);

  const res = await fetch(`${API_BASE}${path}`, opts);
  const data = await res.json().catch(() => ({ error: 'Ungültige Serverantwort' }));

  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status  = res.status;
    err.details = data.details;
    throw err;
  }
  return data;
}

const api = {
  // ── Auth ──────────────────────────────────────────────────
  async login(username, password) {
    const data = await request('POST', '/auth/login', { username, password });
    setCsrfToken(data.csrfToken);
    return data;
  },
  async register(username, email, password) {
    return request('POST', '/auth/register', { username, email, password });
  },
  async logout() {
    const data = await request('POST', '/auth/logout');
    setCsrfToken(null);
    return data;
  },
  async me() {
    const data = await request('GET', '/auth/me');
    if (data.csrfToken) setCsrfToken(data.csrfToken);
    return data;
  },

  // ── Users (Supervisor) ────────────────────────────────────
  async getUsers()             { return request('GET',   '/users'); },
  async getPendingUsers()      { return request('GET',   '/users/pending'); },
  async approveUser(id, active){ return request('PATCH', `/users/${id}/approve`, { active }); },
  async deleteUser(id)         { return request('DELETE',`/users/${id}`); },
  async getUserTopics(id)      { return request('GET',   `/users/${id}/topics`); },

  // ── Topics ────────────────────────────────────────────────
  async getTopics()            { return request('GET',  '/topics'); },
  async getAllTopics()          { return request('GET',  '/topics/all'); },
  async createTopic(data)      { return request('POST', '/topics', data); },
  async activateTopic(id, val) { return request('PATCH',`/topics/${id}/activate`, { is_active: val }); },
  async subscribe(id)          { return request('POST', `/topics/${id}/subscribe`); },
  async unsubscribe(id)        { return request('DELETE',`/topics/${id}/subscribe`); },
  async grantTopic(topicId, userId){ return request('POST', `/topics/${topicId}/grant`, { user_id: userId }); },
  async revokeTopic(topicId, userId){ return request('DELETE', `/topics/${topicId}/grant/${userId}`); },
  async getSubscribers(topicId){ return request('GET',  `/topics/${topicId}/subscribers`); },

  // ── Entries ───────────────────────────────────────────────
  async getEntries(topicId, showDeleted = false) {
    return request('GET', `/entries?topic_id=${topicId}&show_deleted=${showDeleted}`);
  },
  async createEntry(topicId, noteText) {
    return request('POST', '/entries', { topic_id: topicId, note_text: noteText });
  },
  async deleteEntry(id)       { return request('PATCH', `/entries/${id}/delete`); },
  async restoreEntry(id)      { return request('PATCH', `/entries/${id}/restore`); },
};

export { api, setCsrfToken };
