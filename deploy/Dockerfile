# syntax=docker/dockerfile:1
# API image: Express + Prisma + ffmpeg + the NSFW model.
# The server is run through tsx (it imports .ts files without extensions, which
# plain `node` cannot resolve), so dev dependencies stay installed on purpose.
FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates openssl \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Dependencies first so edits to server code don't reinstall the world.
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Prisma client must be generated for this platform (linux/glibc).
COPY prisma ./prisma
RUN npx prisma generate

COPY server ./server

ENV NODE_ENV=production \
    PORT=3001 \
    GLINT_MEDIA_DIR=/data/media

EXPOSE 3001

# migrate deploy is idempotent; it applies any pending migration then starts.
CMD ["sh", "-c", "npx prisma migrate deploy && exec npx tsx server/index.ts"]
