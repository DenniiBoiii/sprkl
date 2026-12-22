# syntax=docker/dockerfile:1
# API image: Express + Prisma + ffmpeg + the NSFW model + whisper.cpp captions.
# The server is run through tsx (it imports .ts files without extensions, which
# plain `node` cannot resolve), so dev dependencies stay installed on purpose.

# whisper.cpp is built in its own stage so the compilers and source tree never
# reach the runtime image. The quantised base.en model (~60 MB) is baked in:
# captions run fully offline on the box, no audio leaves the server.
FROM node:22-bookworm-slim AS whisper
ARG WHISPER_VERSION=v1.9.6
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch ${WHISPER_VERSION} https://github.com/ggml-org/whisper.cpp.git /src \
 && cmake -S /src -B /src/build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_SERVER=OFF -DWHISPER_BUILD_EXAMPLES=ON \
 && cmake --build /src/build --config Release -j"$(nproc)" --target whisper-cli \
 && curl -fsSL -o /src/ggml-base.en-q5_1.bin https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin \
 && test -s /src/ggml-base.en-q5_1.bin

FROM node:22-bookworm-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg ca-certificates openssl libgomp1 \
 && rm -rf /var/lib/apt/lists/*

COPY --from=whisper /src/build/bin/whisper-cli /usr/local/bin/whisper-cli
COPY --from=whisper /src/ggml-base.en-q5_1.bin /opt/whisper/ggml-base.en-q5_1.bin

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
    GLINT_MEDIA_DIR=/data/media \
    WHISPER_BIN=/usr/local/bin/whisper-cli \
    WHISPER_MODEL=/opt/whisper/ggml-base.en-q5_1.bin

EXPOSE 3001

# migrate deploy is idempotent; it applies any pending migration then starts.
CMD ["sh", "-c", "npx prisma migrate deploy && exec npx tsx server/index.ts"]
