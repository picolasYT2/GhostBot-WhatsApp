FROM node:24-bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg libwebp-tools python3-venv \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/yt-dlp \
    && /opt/yt-dlp/bin/pip install --no-cache-dir 'yt-dlp[default]==2026.12.12'
WORKDIR /app/bot
COPY bot/package.json bot/package-lock.json ./
RUN npm ci --omit=dev
COPY bot/ ./
ENV NODE_ENV=production GHOST_HOSTED=1 YT_DLP_PATH=/opt/yt-dlp/bin/yt-dlp \
    GHOST_WEBPMUX=/usr/bin/webpmux GHOST_DWEBP=/usr/bin/dwebp
CMD ["node", "index.js"]
