/**
 * NotesApp – Frontend Hauptanwendung
 * Vanilla JS Single-Page-Application
 */

import { api } from './api.js';

// ── State ──────────────────────────────────────────────────
let state = {
  user:        null,
  topics:      [],
  entries:     [],
  currentTopic: null,
  showDeleted: false,
};

// ── DOM Refs ───────────────────────────────────────────────
const $ = id => document.getElementById(id);

// ── Toast Notifications ────────────────────────────────────
function toast(msg, type = 'info', duration = 4000) {
  const ct = $('toast-container');
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = msg;
  ct.appendChild(el);
  setTimeout(() => el.remove(), duration);
}

// ── XSS-safe text rendering ───────────────────────────────
function esc(str) {
  const d = document.createElement('div');
  d.appendChild(document.createTextNode(str));
  return d.innerHTML;
}

function formatDate(dt) {
  return new Date(dt).toLocaleString('de-DE', {
    year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', second:'2-digit'
  });
}

// ── Page Routing ───────────────────────────────────────────
function showPage(name) {
  document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
  $(name + '-page').classList.remove('hidden');
}

function showTab(name) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${name}`));
}

// ── Auth ───────────────────────────────────────────────────
async function init() {
  try {
    const data = await api.me();

    // Prüfe, ob user existiert (wichtig bei Fehlern!)
    if (!data || !data.user) {
      console.warn('Keine Benutzerdaten vom Server erhalten');
      showPage('login');
      return;
    }

    state.user = data.user;
    renderApp();
  } catch (err) {
    console.error('Init-Fehler:', err);
    showPage('login');
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const btn  = $('login-btn');
  const user = $('login-username').value.trim();
  const pass = $('login-password').value;

  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>';

  try {
    const data   = await api.login(user, pass);
    state.user   = data.user;
    renderApp();
  } catch (err) {
    toast(err.message || 'Anmeldung fehlgeschlagen', 'error');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Anmelden';
  }
}

async function handleLogout() {
  try { await api.logout(); } catch (_) {}
  state = { user: null, topics: [], entries: [], currentTopic: null, showDeleted: false };
  showPage('login');
  $('login-password').value = '';
}

// ── Register Modal ─────────────────────────────────────────
function openRegister() { $('register-modal').classList.remove('hidden'); }
function closeRegister() { $('register-modal').classList.add('hidden'); }

async function handleRegister(e) {
  e.preventDefault();
  const user  = $('reg-username').value.trim();
  const email = $('reg-email').value.trim();
  const pass  = $('reg-password').value;
  const pass2 = $('reg-password2').value;

  if (pass !== pass2) { toast('Passwörter stimmen nicht überein', 'error'); return; }

  try {
    await api.register(user, email, pass);
    toast('Registrierung erfolgreich! Bitte warten Sie auf die Freigabe durch einen Supervisor.', 'success', 6000);
    closeRegister();
    document.querySelectorAll('#register-modal input').forEach(i => i.value = '');
  } catch (err) {
    const detail = err.details ? '\n' + err.details.join(', ') : '';
    toast((err.message || 'Registrierung fehlgeschlagen') + detail, 'error', 6000);
  }
}

// ── Password Strength ──────────────────────────────────────
function checkPasswordStrength(password) {
  let score = 0;
  if (password.length >= 8)      score++;
  if (/[A-Z]/.test(password))   score++;
  if (/[a-z]/.test(password))   score++;
  if (/\d/.test(password))       score++;
  if (/[^A-Za-z0-9]/.test(password)) score++;
  return score;
}

function updateStrengthBar(score) {
  const bars  = document.querySelectorAll('.pw-bar');
  const label = $('pw-strength-label');
  const classes = ['', 'weak', 'medium', 'medium', 'strong', 'strong'];
  const labels  = ['', 'Sehr schwach', 'Schwach', 'Mittel', 'Stark', 'Sehr stark'];

  bars.forEach((bar, i) => {
    bar.className = 'pw-bar';
    if (i < score) bar.classList.add(classes[score]);
  });
  if (label) label.textContent = labels[score] || '';
}

// ── Main App Render ────────────────────────────────────────
async function renderApp() {
  showPage('app');

  // Header
  $('header-username').textContent = state.user.username;
  const badge = $('header-role-badge');
  badge.textContent = state.user.role === 'supervisor' ? 'Supervisor' : 'User';
  badge.className   = 'user-badge' + (state.user.role === 'supervisor' ? ' supervisor' : '');

  // Supervisor-Tab ein-/ausblenden
  const adminTab = $('tab-admin-btn');
  if (adminTab) adminTab.classList.toggle('hidden', state.user.role !== 'supervisor');

  await loadTopics();
  renderTopicSelector();

  // WICHTIG: Verstecke Einträge initial
  $('new-entry-section').classList.add('hidden');
  $('entries-section').classList.add('hidden');

  showTab('notes');
}

// ── Topics ─────────────────────────────────────────────────
async function loadTopics() {
  try {
    const data = await api.getTopics();
    state.topics = data.topics;
  } catch (err) {
    toast('Themen konnten nicht geladen werden: ' + err.message, 'error');
  }
}

function renderTopicSelector() {
  const sel = $('topic-select');
  const current = state.currentTopic;
  sel.innerHTML = '<option value="">— Thema wählen —</option>';

  state.topics.forEach(t => {
    const opt = document.createElement('option');
    opt.value       = t.topic_id;
    opt.textContent = t.topic_text + (t.is_active === false ? ' (inaktiv)' : '');
    if (current && current.topic_id === t.topic_id) opt.selected = true;
    sel.appendChild(opt);
  });

  if (current) loadEntries(current.topic_id);
}

function parseTopicId(value) {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return null;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
}

async function handleTopicChange(e) {
  const topicId = parseTopicId(e.target.value);
  const newEntrySection = $('new-entry-section');
  const entriesSection = $('entries-section');

  // Kein Thema ausgewählt
  if (!topicId) {
    state.currentTopic = null;
    state.entries = [];
    newEntrySection.classList.add('hidden');
    entriesSection.classList.add('hidden');
    return;
  }

  const topic = state.topics.find(t => t.topic_id === topicId);
  if (!topic) {
    toast('Thema nicht gefunden', 'error');
    return;
  }

  state.currentTopic = topic;
  await loadEntries(topicId);

  // Zeige "Neuer Eintrag" nur bei aktivem Thema
  newEntrySection.classList.remove('hidden');
  entriesSection.classList.remove('hidden');
}

async function handleNewTopic() {
  const input = $('new-topic-input').value.trim();
  const desc  = $('new-topic-desc').value.trim();
  if (!input) { toast('Bitte Themenname eingeben', 'error'); return; }

  try {
    const data = await api.createTopic({ topic_text: input, description: desc });
    toast(data.message, 'success');
    $('new-topic-input').value = '';
    $('new-topic-desc').value  = '';
    await loadTopics();
    renderTopicSelector();
    if (state.user.role === 'supervisor') renderAdminTopics();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ── Entries ────────────────────────────────────────────────
async function loadEntries(topicId) {
  const validTopicId = parseTopicId(topicId);

  if (!validTopicId) {
    state.entries = [];
    renderEntries();
    return;
  }

  const section = $('entries-section');
  section.classList.remove('hidden');
  $('entries-list').innerHTML = '<div class="empty-state"><span class="spinner"></span></div>';

  try {
    const data = await api.getEntries(validTopicId, state.showDeleted);
    state.entries = data.entries || [];
    renderEntries();
  } catch (err) {
    console.error('Fehler beim Laden der Einträge:', err);
    toast(err.message || 'Fehler beim Laden der Einträge', 'error');
    state.entries = [];
    renderEntries();
  }
}

function renderEntries() {
  const list  = $('entries-list');
  const count = $('entries-count');

  if (count) count.textContent = `${state.entries.length} Einträge`;

  if (!state.entries.length) {
    list.innerHTML = '<div class="empty-state"><span class="empty-icon">📝</span>Noch keine Einträge für dieses Thema.</div>';
    return;
  }

  list.innerHTML = state.entries.map(e => {
    const isSupervisor = state.user.role === 'supervisor';
    const isOwner      = e.author === state.user.username;
    const canDelete    = !e.deleted && (isOwner || isSupervisor);
    const canRestore   = e.deleted && isSupervisor;

    return `
      <div class="entry-card ${e.deleted ? 'deleted' : ''}" data-id="${e.entry_id}">
        <div class="entry-meta">
          <span class="entry-time">🕐 ${esc(formatDate(e.timestamp))}</span>
          <span class="entry-author">@${esc(e.author)}</span>
          ${e.deleted ? `<span class="entry-deleted-badge">gelöscht${e.deleted_by_name ? ` von @${esc(e.deleted_by_name)}` : ''}</span>` : ''}
          <span class="entry-spacer"></span>
          ${canDelete  ? `<button class="btn btn-sm btn-danger" onclick="window.app.deleteEntry(${e.entry_id})">🗑 Löschen</button>` : ''}
          ${canRestore ? `<button class="btn btn-sm btn-success" onclick="window.app.restoreEntry(${e.entry_id})">↩ Wiederherstellen</button>` : ''}
        </div>
        <div class="entry-text">${esc(e.note_text)}</div>
      </div>`;
  }).join('');
}

async function handleNewEntry(e) {
  e.preventDefault();
  if (!state.currentTopic) { toast('Bitte zuerst ein Thema wählen', 'error'); return; }

  const textarea = $('new-entry-text');
  const text     = textarea.value.trim();
  if (!text) { toast('Bitte Text eingeben', 'error'); return; }

  const btn = $('submit-entry-btn');
  btn.disabled = true;

  try {
    const data = await api.createEntry(state.currentTopic.topic_id, text);
    textarea.value = '';
    // Neuen Eintrag oben einfügen
    state.entries.unshift(data.entry);
    renderEntries();
    toast('Eintrag gespeichert', 'success');
  } catch (err) {
    toast(err.message, 'error');
  } finally {
    btn.disabled = false;
  }
}

async function deleteEntry(entryId) {
  if (!confirm('Eintrag als gelöscht markieren? (Er bleibt durchgestrichen sichtbar)')) return;
  try {
    await api.deleteEntry(entryId);
    const idx = state.entries.findIndex(e => e.entry_id === entryId);
    if (idx >= 0) {
      state.entries[idx].deleted = true;
      state.entries[idx].deleted_by_name = state.user.username;
    }
    renderEntries();
    toast('Eintrag als gelöscht markiert', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function restoreEntry(entryId) {
  try {
    await api.restoreEntry(entryId);
    const idx = state.entries.findIndex(e => e.entry_id === entryId);
    if (idx >= 0) state.entries[idx].deleted = false;
    renderEntries();
    toast('Eintrag wiederhergestellt', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ── Topics Tab (User) ──────────────────────────────────────
async function renderTopicsTab() {
  const body = $('topics-list-body');
  body.innerHTML = '<tr><td colspan="4" style="text-align:center;padding:24px"><span class="spinner"></span></td></tr>';

  try {
    const data   = await api.getAllTopics();
    const topics = data.topics;

    if (!topics.length) {
      body.innerHTML = '<tr><td colspan="4"><div class="empty-state">Keine Themen verfügbar</div></td></tr>';
      return;
    }

    body.innerHTML = topics.map(t => `
      <tr>
        <td><strong>${esc(t.topic_text)}</strong></td>
        <td style="color:var(--text-muted);font-size:.8125rem">${esc(t.description || '—')}</td>
        <td>@${esc(t.creator_name)}</td>
        <td class="actions">
          ${t.subscribed
            ? `<button class="btn btn-sm btn-danger"   onclick="window.app.unsubscribeTopic(${t.topic_id}, this)">Abbestellen</button>`
            : `<button class="btn btn-sm btn-success"  onclick="window.app.subscribeTopic(${t.topic_id}, this)">Abonnieren</button>`
          }
        </td>
      </tr>`).join('');
  } catch (err) {
    body.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--danger)">${esc(err.message)}</td></tr>`;
  }
}

async function subscribeTopic(topicId, btn) {
  btn.disabled = true;
  try {
    await api.subscribe(topicId);
    await loadTopics();
    renderTopicSelector();
    await renderTopicsTab();
    toast('Thema abonniert', 'success');
  } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
}

async function unsubscribeTopic(topicId, btn) {
  btn.disabled = true;
  try {
    await api.unsubscribe(topicId);
    if (state.currentTopic?.topic_id === topicId) {
      state.currentTopic = null;
      $('entries-section').classList.add('hidden');
      $('new-entry-section').classList.add('hidden');
    }
    await loadTopics();
    renderTopicSelector();
    await renderTopicsTab();
    toast('Abonnement beendet', 'success');
  } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
}

// ── Admin Panel ────────────────────────────────────────────
async function renderAdminPanel() {
  await Promise.all([renderAdminUsers(), renderAdminTopics()]);
  updatePendingBadge();
}

async function renderAdminUsers() {
  const body = $('admin-users-body');
  body.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:24px"><span class="spinner"></span></td></tr>';

  try {
    const data  = await api.getUsers();
    const users = data.users;

    if (!users.length) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty-state">Keine Benutzer</div></td></tr>';
      return;
    }

    body.innerHTML = users.map(u => `
      <tr>
        <td><strong>${esc(u.username)}</strong></td>
        <td style="font-size:.8125rem;color:var(--text-muted)">${esc(u.email)}</td>
        <td><span class="badge ${u.role === 'supervisor' ? 'badge-active' : 'badge-inactive'}">${esc(u.role)}</span></td>
        <td><span class="badge ${u.active ? 'badge-active' : 'badge-pending'}">${u.active ? 'Aktiv' : 'Ausstehend'}</span></td>
        <td class="actions">
          ${u.role !== 'supervisor' && u.user_id !== state.user.user_id ? `
            ${!u.active
              ? `<button class="btn btn-sm btn-success" onclick="window.app.approveUser(${u.user_id}, true)">✓ Freigeben</button>`
              : `<button class="btn btn-sm btn-secondary" onclick="window.app.approveUser(${u.user_id}, false)">Deaktivieren</button>`
            }
            <button class="btn btn-sm btn-danger" onclick="window.app.deleteUser(${u.user_id}, '${esc(u.username)}')">🗑</button>
          ` : '<span style="color:var(--text-muted);font-size:.8rem">—</span>'}
        </td>
      </tr>`).join('');
  } catch (err) {
    body.innerHTML = `<tr><td colspan="5" style="color:var(--danger)">${esc(err.message)}</td></tr>`;
  }
}

async function renderAdminTopics() {
  const body = $('admin-topics-body');
  body.innerHTML = '<tr><td colspan="5" style="text-align:center;padding:24px"><span class="spinner"></span></td></tr>';

  try {
    const data   = await api.getTopics();
    const topics = data.topics;

    if (!topics.length) {
      body.innerHTML = '<tr><td colspan="5"><div class="empty-state">Keine Themen</div></td></tr>';
      return;
    }

    body.innerHTML = topics.map(t => `
      <tr>
        <td><strong>${esc(t.topic_text)}</strong></td>
        <td style="font-size:.8125rem;color:var(--text-muted)">${esc(t.description || '—')}</td>
        <td>@${esc(t.creator_name)}</td>
        <td><span class="badge ${t.is_active ? 'badge-active' : 'badge-pending'}">${t.is_active ? 'Aktiv' : 'Inaktiv'}</span></td>
        <td class="actions">
          ${t.is_active
            ? `<button class="btn btn-sm btn-secondary" onclick="window.app.toggleTopic(${t.topic_id}, false)">Deaktivieren</button>`
            : `<button class="btn btn-sm btn-success"   onclick="window.app.toggleTopic(${t.topic_id}, true)">Aktivieren</button>`
          }
          <button class="btn btn-sm btn-secondary" onclick="window.app.showGrantModal(${t.topic_id}, '${esc(t.topic_text)}')">Zugriff vergeben</button>
        </td>
      </tr>`).join('');
  } catch (err) {
    body.innerHTML = `<tr><td colspan="5" style="color:var(--danger)">${esc(err.message)}</td></tr>`;
  }
}

async function approveUser(userId, active) {
  try {
    const data = await api.approveUser(userId, active);
    toast(data.message, 'success');
    await renderAdminUsers();
    updatePendingBadge();
  } catch (err) { toast(err.message, 'error'); }
}

async function deleteUser(userId, username) {
  if (!confirm(`Benutzer "${username}" wirklich löschen? Alle seine Einträge bleiben erhalten.`)) return;
  try {
    await api.deleteUser(userId);
    toast(`Benutzer "${username}" gelöscht`, 'success');
    await renderAdminUsers();
  } catch (err) { toast(err.message, 'error'); }
}

async function toggleTopic(topicId, activate) {
  try {
    const data = await api.activateTopic(topicId, activate);
    toast(data.message, 'success');
    await renderAdminTopics();
    await loadTopics();
    renderTopicSelector();
  } catch (err) { toast(err.message, 'error'); }
}

// ── Grant Access Modal ─────────────────────────────────────
let _grantTopicId = null;

async function showGrantModal(topicId, topicText) {
  _grantTopicId = topicId;
  $('grant-topic-name').textContent = topicText;

  // Benutzer und bestehende Abonnenten laden
  const [usersData, subsData] = await Promise.all([
    api.getUsers(),
    api.getSubscribers(topicId),
  ]);

  const subsIds = new Set(subsData.subscribers.map(s => s.user_id));
  const eligible = usersData.users.filter(u => u.role === 'user' && u.active);

  const sel = $('grant-user-select');
  sel.innerHTML = '<option value="">— Benutzer wählen —</option>';
  eligible.forEach(u => {
    const opt = document.createElement('option');
    opt.value = u.user_id;
    opt.textContent = `@${u.username}` + (subsIds.has(u.user_id) ? ' ✓ (hat bereits Zugriff)' : '');
    if (subsIds.has(u.user_id)) opt.disabled = true;
    sel.appendChild(opt);
  });

  // Aktuelle Abonnenten anzeigen
  const subsList = $('current-subscribers');
  subsList.innerHTML = subsData.subscribers.length
    ? subsData.subscribers.map(s => `
        <span class="badge badge-active" style="margin:2px">
          @${esc(s.username)}
          <button style="background:none;border:none;cursor:pointer;color:inherit;margin-left:4px"
            onclick="window.app.revokeTopicAccess(${topicId}, ${s.user_id}, this)">✕</button>
        </span>`).join('')
    : '<span style="color:var(--text-muted);font-size:.8125rem">Keine Abonnenten</span>';

  $('grant-modal').classList.remove('hidden');
}

async function handleGrantAccess() {
  const userId = parseInt($('grant-user-select').value, 10);
  if (!userId) { toast('Bitte Benutzer wählen', 'error'); return; }

  try {
    const data = await api.grantTopic(_grantTopicId, userId);
    toast(data.message, 'success');
    await showGrantModal(_grantTopicId, $('grant-topic-name').textContent);
  } catch (err) { toast(err.message, 'error'); }
}

async function revokeTopicAccess(topicId, userId, btn) {
  btn.disabled = true;
  try {
    await api.revokeTopic(topicId, userId);
    toast('Zugriff entzogen', 'success');
    await showGrantModal(topicId, $('grant-topic-name').textContent);
  } catch (err) { toast(err.message, 'error'); btn.disabled = false; }
}

async function updatePendingBadge() {
  try {
    const data  = await api.getPendingUsers();
    const badge = $('pending-badge');
    const count = data.users.length;
    badge.textContent = count;
    badge.classList.toggle('hidden', count === 0);
  } catch (_) {}
}

// ── Event Listeners ────────────────────────────────────────
function bindEvents() {
  // Login
  $('login-form').addEventListener('submit', handleLogin);
  $('show-register').addEventListener('click', e => { e.preventDefault(); openRegister(); });

  // Register
  $('register-form').addEventListener('submit', handleRegister);
  $('close-register').addEventListener('click', closeRegister);
  $('register-modal').addEventListener('click', e => { if (e.target === $('register-modal')) closeRegister(); });
  $('reg-password').addEventListener('input', e => updateStrengthBar(checkPasswordStrength(e.target.value)));

  // Header
  $('logout-btn').addEventListener('click', handleLogout);

  // Tabs
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const tab = btn.dataset.tab;
      showTab(tab);
      if (tab === 'topics') await renderTopicsTab();
      if (tab === 'admin')  await renderAdminPanel();
    });
  });

  // Notes
  $('topic-select').addEventListener('change', handleTopicChange);
  $('add-topic-btn').addEventListener('click', handleNewTopic);
  $('entry-form').addEventListener('submit', handleNewEntry);
  $('toggle-deleted').addEventListener('change', async e => {
    state.showDeleted = e.target.checked;
    if (state.currentTopic) await loadEntries(state.currentTopic.topic_id);
  });

  // Grant modal
  $('grant-access-btn').addEventListener('click', handleGrantAccess);
  $('close-grant-modal').addEventListener('click', () => $('grant-modal').classList.add('hidden'));
  $('grant-modal').addEventListener('click', e => { if (e.target === $('grant-modal')) $('grant-modal').classList.add('hidden'); });
}

// ── Global Exports (for inline onclick) ───────────────────
window.app = {
  deleteEntry, restoreEntry,
  approveUser, deleteUser,
  toggleTopic, showGrantModal, revokeTopicAccess,
  subscribeTopic, unsubscribeTopic,
};

// ── Bootstrap ──────────────────────────────────────────────
bindEvents();
init();
