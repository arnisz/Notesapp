# 🗂️ NotesApp – Kollaborative Notizsammlung

Eine produktionsreife Web-App zur themenbasierten, kollaborativen Notizverwaltung mit Rollen-basierter Zugriffskontrolle.

---

## 📋 Inhaltsverzeichnis

1. [Architektur](#architektur)
2. [Datenbankschema](#datenbankschema)
3. [Sicherheitskonzept](#sicherheitskonzept)
4. [API-Dokumentation](#api-dokumentation)
5. [Lokale Entwicklung](#lokale-entwicklung)
6. [Deployment auf Hetzner VPS](#deployment-auf-hetzner-vps)
7. [Konfiguration](#konfiguration)

---

## Architektur

```
                    ┌─────────────────────────────────────────┐
                    │              Hetzner VPS                │
                    │                                         │
  Browser  ──HTTPS──►  Nginx (Port 443)                       │
                    │     │                                   │
                    │     ├──/api/──► Backend (Node.js :3000) │
                    │     │               │                   │
                    │     │          MariaDB (:3306)          │
                    │     │          [internes Netz]          │
                    │     │                                   │
                    │     └──/──────► Frontend (Nginx :80)    │
                    │                (Static HTML/CSS/JS)     │
                    └─────────────────────────────────────────┘
```

**Stack:**
| Schicht       | Technologie                          |
|---------------|--------------------------------------|
| Frontend      | Vanilla JS (ES Modules), CSS3        |
| Backend       | Node.js 20 LTS, Express 4            |
| Datenbank     | MariaDB 11                           |
| Proxy         | Nginx (TLS-Termination, Rate Limit)  |
| Containerisierung | Docker + Docker Compose          |
| Auth          | JWT (httpOnly Cookie) + CSRF         |
| Logging       | Winston (Datei + Console)            |

---

## Datenbankschema

```
users
├── user_id       PK
├── username      UNIQUE
├── email         UNIQUE
├── password_hash bcrypt(sha256(password+pepper))
├── role          supervisor | user
├── active        Freigabe durch Supervisor
├── created_at
└── last_login

topics
├── topic_id     PK
├── topic_text
├── description
├── created_by   FK → users
├── is_active    Global-Freischaltung durch Supervisor
└── created_at

user_topics         (Viele-zu-viele: User ↔ Topic)
├── user_id    FK → users
├── topic_id   FK → topics
├── granted_by FK → users
└── granted_at

entries
├── entry_id   PK
├── timestamp  DEFAULT CURRENT_TIMESTAMP (unveränderbar)
├── topic_id   FK → topics
├── user_id    FK → users
├── note_text
├── deleted    Soft-Delete (Anzeige durchgestrichen)
├── deleted_at
└── deleted_by FK → users

security_log       (Auditprotokoll)
├── log_id
├── event_time
├── event_type
├── user_id    FK → users (nullable)
├── ip_address
├── user_agent
└── details    JSON
```

---

## Sicherheitskonzept

### Passwort-Hashing (Zweifaches Hashing)
```
Klartext → HMAC-SHA256(password, pepper) → bcrypt(hash, rounds=12) → DB
```
- **Pepper**: Serverseitig (nicht in DB), schützt bei DB-Dump
- **bcrypt**: Adaptiver Cost-Faktor, integriertes Salting, Brute-Force-sicher
- **HMAC statt einfachem SHA-256**: Verhindert Length-Extension-Angriffe

### Authentifizierung & CSRF
- JWT in **httpOnly, Secure, SameSite=Strict** Cookie → kein JS-Zugriff
- CSRF-Token im JWT-Payload, bei Login zurückgegeben
- Client sendet CSRF-Token als `X-CSRF-Token` Header
- Server verifiziert Header gegen JWT-Payload (Double-Submit-Muster)

### SQL-Injection Schutz
- Ausschließlich parametrisierte Queries via mysql2 `execute()`
- Kein String-Concatenation in SQL
- `multipleStatements: false` in DB-Verbindung

### XSS-Schutz
- Frontend: `document.createTextNode()` für alle Benutzerdaten
- Backend: Helmet CSP-Header
- Input-Validierung via Joi (stripUnknown, Typen-Enforcement)

### Rate Limiting
| Endpunkt       | Limit            |
|----------------|------------------|
| Alle API       | 100 req / 15 Min |
| Login          | 10 req / 15 Min  |
| Registrierung  | 10 req / 15 Min  |
| Nginx (global) | 20 req/s + burst |
| Auth (Nginx)   | 5 req/min + burst|

### Security Headers
- `Strict-Transport-Security`: max-age=63072000 (2 Jahre), preload
- `Content-Security-Policy`: Restrictive Policy
- `X-Frame-Options`: DENY
- `X-Content-Type-Options`: nosniff
- `Referrer-Policy`: strict-origin-when-cross-origin
- `Permissions-Policy`: Kamera/Mikrofon/Geolocation gesperrt

### RBAC
| Aktion                      | User | Supervisor |
|-----------------------------|------|------------|
| Eigene Notizen erstellen    | ✅   | ✅         |
| Eigene Notizen löschen (soft) | ✅  | ✅         |
| Fremde Notizen löschen      | ❌   | ✅         |
| Themen vorschlagen          | ✅   | ✅ (direkt aktiv) |
| Themen aktivieren           | ❌   | ✅         |
| Benutzer freigeben/ablehnen | ❌   | ✅         |
| Benutzer löschen            | ❌   | ✅         |
| Zugriff auf Themen vergeben | ❌   | ✅         |
| Security-Log einsehen       | ❌   | (DB direkt)|

---

## API-Dokumentation

### Auth

| Method | Endpoint              | Beschreibung                    |
|--------|-----------------------|---------------------------------|
| POST   | `/api/auth/register`  | Selbstregistrierung             |
| POST   | `/api/auth/login`     | Anmeldung → JWT-Cookie          |
| POST   | `/api/auth/logout`    | Abmeldung, Cookie löschen       |
| GET    | `/api/auth/me`        | Aktuellen Benutzer abrufen      |

**Login Response:**
```json
{
  "user": { "user_id": 1, "username": "...", "role": "supervisor" },
  "csrfToken": "abc123..."
}
```

### Benutzer (Supervisor only)

| Method | Endpoint                    | Beschreibung               |
|--------|-----------------------------|----------------------------|
| GET    | `/api/users`                | Alle Benutzer              |
| GET    | `/api/users/pending`        | Ausstehende Anfragen       |
| PATCH  | `/api/users/:id/approve`    | `{ active: bool }`         |
| DELETE | `/api/users/:id`            | Benutzer löschen           |
| GET    | `/api/users/:id/topics`     | Themen eines Benutzers     |

### Themen

| Method | Endpoint                        | Beschreibung                  |
|--------|---------------------------------|-------------------------------|
| GET    | `/api/topics`                   | Eigene Themen (User) / Alle (Supervisor) |
| GET    | `/api/topics/all`               | Alle aktiven (für Abo-Auswahl)|
| POST   | `/api/topics`                   | Thema erstellen/vorschlagen   |
| PATCH  | `/api/topics/:id/activate`      | `{ is_active: bool }` (Supervisor) |
| POST   | `/api/topics/:id/subscribe`     | Abonnieren                    |
| DELETE | `/api/topics/:id/subscribe`     | Abonnement kündigen           |
| POST   | `/api/topics/:id/grant`         | `{ user_id }` (Supervisor)    |
| DELETE | `/api/topics/:id/grant/:userId` | Zugriff entziehen (Supervisor)|
| GET    | `/api/topics/:id/subscribers`   | Abonnenten (Supervisor)       |

### Einträge

| Method | Endpoint                   | Beschreibung                         |
|--------|----------------------------|--------------------------------------|
| GET    | `/api/entries?topic_id=X`  | Einträge abrufen (+ `show_deleted`)  |
| POST   | `/api/entries`             | `{ topic_id, note_text }`            |
| PATCH  | `/api/entries/:id/delete`  | Soft-Delete                          |
| PATCH  | `/api/entries/:id/restore` | Wiederherstellen (Supervisor)        |

**Alle schreibenden Requests benötigen:**
```
X-CSRF-Token: <token-from-login-response>
Cookie: auth_token=<jwt>   (automatisch durch Browser)
```

---

## Lokale Entwicklung

### Voraussetzungen
- Docker & Docker Compose
- Node.js 20+ (optional, für Tests ohne Docker)

### Setup

```bash
# Repository klonen
git clone https://github.com/yourorg/notesapp.git
cd notesapp

# Umgebungsvariablen konfigurieren
cp backend/.env.example backend/.env
# → backend/.env bearbeiten!

# Container starten
docker compose up -d

# Supervisor anlegen (einmalig)
docker compose exec backend node src/utils/seed.js
```

Zugriff: `http://localhost:8080`

### Tests ausführen

```bash
cd backend
npm install
npm test
```

---

## Deployment auf Hetzner VPS

### 1. Server vorbereiten (Hetzner CX21 oder größer, Ubuntu 22.04)

```bash
# Als root:
apt update && apt upgrade -y
apt install -y docker.io docker-compose-v2 ufw fail2ban

# Firewall konfigurieren
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp     # SSH
ufw allow 80/tcp     # HTTP
ufw allow 443/tcp    # HTTPS
ufw enable

# fail2ban aktivieren
systemctl enable --now fail2ban

# Deployment-Benutzer
adduser deploy
usermod -aG docker deploy
```

### 2. SSH-Key einrichten

```bash
# Auf lokalem Rechner:
ssh-copy-id deploy@<server-ip>

# Root-Login deaktivieren (in /etc/ssh/sshd_config):
PermitRootLogin no
PasswordAuthentication no
systemctl restart sshd
```

### 3. App deployen

```bash
# Als deploy-Benutzer:
cd /opt
git clone https://github.com/yourorg/notesapp.git
cd notesapp

# Produktions-Env konfigurieren
cp backend/.env.example backend/.env
nano backend/.env  # Alle Secrets setzen!

# .env für Docker Compose (Domain etc.)
cat > .env << 'EOF'
DOMAIN=yourdomain.com
DB_ROOT_PASSWORD=<starkes-root-passwort>
DB_NAME=notesapp
DB_USER=notesapp
DB_PASSWORD=<starkes-db-passwort>
EOF
```

### 4. SSL-Zertifikat (Let's Encrypt)

```bash
# Temporärer Nginx für ACME-Challenge
docker run -d --name temp-nginx -p 80:80 \
  -v /opt/notesapp/nginx/certbot:/var/www/certbot \
  nginx:alpine

# Certbot
docker run --rm \
  -v /etc/letsencrypt:/etc/letsencrypt \
  -v /opt/notesapp/nginx/certbot:/var/www/certbot \
  certbot/certbot certonly --webroot \
  --webroot-path=/var/www/certbot \
  --email admin@yourdomain.com \
  --agree-tos --no-eff-email \
  -d yourdomain.com -d www.yourdomain.com

docker stop temp-nginx && docker rm temp-nginx
```

### 5. Nginx-Konfiguration anpassen

```bash
# yourdomain.com in nginx/notesapp.conf ersetzen
sed -i 's/yourdomain.com/IhreDomain.de/g' nginx/notesapp.conf
```

### 6. Produktion starten

```bash
# Produktion starten
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d

# Supervisor anlegen
docker compose exec backend node src/utils/seed.js

# SUPERVISOR_PASSWORD danach aus .env entfernen!
```

### 7. Automatische Zertifikatserneuerung

```bash
# Cronjob für Certbot
(crontab -l; echo "0 3 * * * cd /opt/notesapp && docker compose exec certbot certbot renew --quiet && docker compose exec nginx nginx -s reload") | crontab -
```

### 8. Monitoring & Logs

```bash
# Logs anzeigen
docker compose logs -f backend
docker compose logs -f nginx

# Security-Log (letzte 50 Einträge)
docker compose exec db mariadb -u notesapp -p notesapp \
  -e "SELECT event_time, event_type, user_id, ip_address, details FROM security_log ORDER BY event_time DESC LIMIT 50\G"

# Backup
mysqldump -h localhost -u notesapp -p notesapp > backup_$(date +%Y%m%d).sql
```

---

## Konfiguration

### Pflichtfelder in `backend/.env`

| Variable          | Beschreibung                              |
|-------------------|-------------------------------------------|
| `JWT_SECRET`      | Min. 64 zufällige Zeichen                 |
| `PASSWORD_PEPPER` | Zufälliger Wert – **NIEMALS ÄNDERN!**     |
| `DB_PASSWORD`     | Starkes Datenbankpasswort                 |
| `ALLOWED_ORIGIN`  | `https://yourdomain.com`                  |

Generierung sicherer Secrets:
```bash
openssl rand -base64 64   # JWT_SECRET
openssl rand -base64 32   # PASSWORD_PEPPER, CSRF_SECRET
```

---

## Sicherheits-Checkliste vor Produktionsstart

- [ ] Alle Secrets in `.env` gesetzt (keine Defaults!)
- [ ] `NODE_ENV=production` gesetzt
- [ ] HTTPS aktiv (Zertifikat vorhanden)
- [ ] Firewall konfiguriert (nur Port 80/443 offen)
- [ ] fail2ban aktiv
- [ ] Root-SSH deaktiviert
- [ ] Supervisor-Account angelegt, Seed-Passwort aus `.env` entfernt
- [ ] Log-Rotation konfiguriert
- [ ] Backup-Strategie implementiert
- [ ] `BCRYPT_ROUNDS` mind. 12 (Produktion)
