FROM nginx:1.25-alpine

# Sicherheits-Updates
RUN apk upgrade --no-cache

# Nginx-Konfiguration
COPY nginx-frontend.conf /etc/nginx/conf.d/default.conf

# Frontend-Dateien
COPY index.html /usr/share/nginx/html/
COPY css/       /usr/share/nginx/html/css/
COPY js/        /usr/share/nginx/html/js/

# Nicht-privilegierter Benutzer
RUN chown -R nginx:nginx /usr/share/nginx/html && \
    chmod -R 755 /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s \
  CMD wget -qO- http://localhost/health || exit 1
