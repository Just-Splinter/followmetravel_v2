# API followmetravel — image de production.
#   docker build -t <registry>/followmetravel-api:<tag> api/
#
# Debian slim plutôt qu'alpine : argon2 publie des binaires précompilés glibc,
# pas besoin de toolchain dans l'image.

FROM node:22.20.0-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22.20.0-bookworm-slim
ENV NODE_ENV=production
# Vidéos marketing (api/src/social/video) : ffmpeg de Debian (libx264, AAC),
# sans paquets recommandés. Textes rendus par sharp (librsvg + pango) avec les
# polices Noto de assets/fonts (latin + arabe, OFL) : fontconfig les lit via
# FONTCONFIG_FILE, cache dans /tmp (racine en lecture seule dans le pod).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/*
ENV FONTCONFIG_FILE=/app/assets/fonts/fonts.conf
# sharp/libvips sous glibc : moins d'arènes malloc = mémoire rendue au lieu
# d'être fragmentée (préparation de 10 photos 4K : RSS 466 → 263 Mo mesurés).
ENV MALLOC_ARENA_MAX=2
# Fuseaux horaires à jour (tzdata 2026c, assets/icu-tz/README.md) : le Maroc est à UTC+0 depuis
# le 20/09/2026, l'ICU de Node 22.20 (tzdata 2025b) le plaçait encore à UTC+1.
ENV ICU_TIMEZONE_FILES_DIR=/app/assets/icu-tz
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY assets ./assets
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
