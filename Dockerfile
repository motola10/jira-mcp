# Multi-stage build: builder compiles TypeScript; production stage runs the server only.
# No dev tools or secrets in the final image. Runtime config via environment variables only.

# -----------------------------------------------------------------------------
# Builder stage: Node 20.11.1 Alpine, install deps, run tsc build
# -----------------------------------------------------------------------------
FROM node:20.11.1-alpine AS builder

WORKDIR /app

# Copy package manifest. Add package-lock.json for reproducible builds (npm ci).
COPY package.json ./
RUN npm install

# Copy TypeScript config and source
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src

# Build: tsc + tsc-alias + copy status-mapping.yaml into dist/config
RUN npm run build

# -----------------------------------------------------------------------------
# Production stage: Node 20.11.1 Alpine, production deps only, dist + migrations
# -----------------------------------------------------------------------------
FROM node:20.11.1-alpine

WORKDIR /app

# Copy package manifest and install production dependencies only
COPY package.json ./
RUN npm install --omit=dev && npm cache clean --force

# Copy built application from builder
COPY --from=builder /app/dist ./dist

# Copy Liquibase config and migrations for runtime (if migrations run in container)
COPY liquibase.properties ./
COPY --from=builder /app/src/db/migrations ./src/db/migrations

# Non-root user (nodejs, UID 1001) per architecture
RUN addgroup -g 1001 -S nodejs && \
    adduser -S nodejs -u 1001 -G nodejs && \
    chown -R nodejs:nodejs /app

USER nodejs

# HTTP transport (optional) listens on 3000; HEALTHCHECK uses GET /health
EXPOSE 3000

# Health check: HTTP GET to /health; interval 30s, timeout 10s, start-period 40s, retries 3
# When MCP_TRANSPORT=http the server exposes /health on port 3000.
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://127.0.0.1:3000/health', (r) => { process.exit(r.statusCode === 200 ? 0 : 1); }).on('error', () => process.exit(1));"

# Start MCP server (entrypoint per project)
CMD ["node", "dist/index.js"]
