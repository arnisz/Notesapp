-- ============================================================
-- NotesApp - Datenbankschema (MariaDB / MySQL)
-- ============================================================
CREATE DATABASE IF NOT EXISTS notesapp
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE notesapp;

-- ── Benutzer ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  user_id      INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  username     VARCHAR(50)     NOT NULL,
  email        VARCHAR(255)    NOT NULL,
  password_hash VARCHAR(255)   NOT NULL,
  role         ENUM('supervisor','user') NOT NULL DEFAULT 'user',
  active       BOOLEAN         NOT NULL DEFAULT FALSE,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_login   DATETIME,
  PRIMARY KEY (user_id),
  UNIQUE KEY uq_username (username),
  UNIQUE KEY uq_email    (email),
  INDEX idx_active (active),
  INDEX idx_role   (role)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Themen ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS topics (
  topic_id     INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  topic_text   VARCHAR(200)    NOT NULL,
  description  TEXT,
  created_by   INT UNSIGNED    NOT NULL,
  is_active    BOOLEAN         NOT NULL DEFAULT FALSE,
  created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (topic_id),
  INDEX idx_active     (is_active),
  INDEX idx_created_by (created_by),
  CONSTRAINT fk_topics_user FOREIGN KEY (created_by)
    REFERENCES users(user_id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Themen-Abonnements ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS user_topics (
  user_id      INT UNSIGNED    NOT NULL,
  topic_id     INT UNSIGNED    NOT NULL,
  granted_by   INT UNSIGNED,
  granted_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, topic_id),
  INDEX idx_topic_id  (topic_id),
  CONSTRAINT fk_ut_user  FOREIGN KEY (user_id)
    REFERENCES users(user_id)  ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_ut_topic FOREIGN KEY (topic_id)
    REFERENCES topics(topic_id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT fk_ut_granted FOREIGN KEY (granted_by)
    REFERENCES users(user_id)  ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Einträge / Notizen ───────────────────────────────────────
CREATE TABLE IF NOT EXISTS entries (
  entry_id     INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  timestamp    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  topic_id     INT UNSIGNED    NOT NULL,
  user_id      INT UNSIGNED    NOT NULL,
  note_text    TEXT            NOT NULL,
  deleted      BOOLEAN         NOT NULL DEFAULT FALSE,
  deleted_at   DATETIME,
  deleted_by   INT UNSIGNED,
  PRIMARY KEY (entry_id),
  INDEX idx_topic_time  (topic_id, timestamp DESC),
  INDEX idx_user_id     (user_id),
  INDEX idx_deleted     (deleted),
  CONSTRAINT fk_entry_topic FOREIGN KEY (topic_id)
    REFERENCES topics(topic_id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_entry_user  FOREIGN KEY (user_id)
    REFERENCES users(user_id)  ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT fk_entry_delby FOREIGN KEY (deleted_by)
    REFERENCES users(user_id)  ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Sicherheits-Log ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS security_log (
  log_id       INT UNSIGNED    NOT NULL AUTO_INCREMENT,
  event_time   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
  event_type   VARCHAR(60)     NOT NULL,
  user_id      INT UNSIGNED,
  ip_address   VARCHAR(45),
  user_agent   VARCHAR(500),
  details      JSON,
  PRIMARY KEY (log_id),
  INDEX idx_event_time (event_time),
  INDEX idx_event_type (event_type),
  INDEX idx_user_id    (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ── Standard-Supervisor anlegen ──────────────────────────────
-- Passwort: SuperAdmin123! (wird beim ersten Start durch .env gesteuert)
-- Dieser Hash muss beim Deployment durch ein sicheres Passwort ersetzt werden!
INSERT IGNORE INTO users (username, email, password_hash, role, active)
VALUES (
  'supervisor',
  'admin@notesapp.local',
  '$REPLACE_WITH_BCRYPT_HASH$',
  'supervisor',
  TRUE
);
