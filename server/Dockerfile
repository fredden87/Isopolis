# Isopolis relay (docs/SELF_HOSTING.md). Build from the repository root, because the relay
# bundles the game's sequencer from src/core/net:
#
#   docker build -f server/Dockerfile -t isopolis-relay .
#   docker run -d --name isopolis-relay -p 8787:8787 -v isopolis-data:/data isopolis-relay

FROM node:22-alpine AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src/core /app/src/core
COPY server/src ./src
RUN npm run build

FROM node:22-alpine
ENV NODE_ENV=production PORT=8787 HOST=0.0.0.0 DATA_DIR=/data
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/server/dist ./dist
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8787
CMD ["node", "dist/server.js"]
