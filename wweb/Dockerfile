# Worker WhatsApp Web (whatsapp-web.js + Chromium du système).
#   docker build -t hamzashoul/followmetravel-wweb:<tag> wweb/
#
# Alpine : Chromium du dépôt (≈ 40 % plus petit que l'image Debian), pas de
# Chromium téléchargé par puppeteer (PUPPETEER_SKIP_DOWNLOAD). Aucun secret ni
# session dans l'image : la session est sur le volume /data (PVC).
FROM node:22.20.0-alpine3.22 AS deps
WORKDIR /app
ENV PUPPETEER_SKIP_DOWNLOAD=true
COPY package.json package-lock.json .npmrc ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

FROM node:22.20.0-alpine3.22
# Racine en lecture seule dans le pod : profil, caches et fichiers temporaires de Chromium dans /tmp (HOME, XDG_*).
ENV NODE_ENV=production \
    PUPPETEER_SKIP_DOWNLOAD=true \
    CHROMIUM_PATH=/usr/bin/chromium-browser \
    SESSION_DIR=/data/session \
    HOME=/tmp \
    XDG_CONFIG_HOME=/tmp/.config \
    XDG_CACHE_HOME=/tmp/.cache \
    NODE_OPTIONS=--max-old-space-size=160
RUN apk add --no-cache chromium nss freetype harfbuzz ttf-freefont font-noto-emoji ca-certificates tini \
  && mkdir -p /data/session && chown -R node:node /data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY src ./src
USER node
EXPOSE 3100
# tini : relaie SIGTERM à Node et ramasse les processus Chromium orphelins.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/main.js"]
