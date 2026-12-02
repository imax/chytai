FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production

# The reader's own dependencies (package.json at the root; the site has web/package.json), first, so this layer is
# cached across code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY src ./src
COPY server ./server
COPY scripts/reader-db-to-state.js ./scripts/
COPY build/icon.png build/landing-desk.mp4 build/landing-phone.mp4 build/landing-desk-poster.jpg build/landing-phone-poster.jpg build/landing-og.jpg ./build/
COPY demo ./demo
COPY free ./free

# The commit, for /agent/health (deploy.yml passes it).
ARG GIT_SHA=""
ENV GIT_SHA=$GIT_SHA
ENV PORT=8080 DATA_DIR=/data
EXPOSE 8080
CMD ["node", "server/index.js"]
