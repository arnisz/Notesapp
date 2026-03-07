# ── Build Stage ───────────────────────────────────────────────
FROM node:20-alpine AS builder

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# ── Production Stage ─────────────────────────────────────────
FROM node:20-alpine

# Sicherheits-Updates + tini für proper PID1
RUN apk upgrade --no-cache && apk add --no-cache tini

# Nicht-privilegierter Benutzer
RUN addgroup -S notesapp && adduser -S -G notesapp notesapp

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY src/ ./src/
COPY package.json ./

# Log-Verzeichnis
RUN mkdir -p /app/logs && chown notesapp:notesapp /app/logs

USER notesapp

EXPOSE 3000

# Healthcheck
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/health || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
