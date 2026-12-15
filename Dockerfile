# BranchPulse API container (used by Back4app Containers; works on any Docker host).
# Configuration comes from environment variables; see README.md ("Backend on Back4app").
FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production

# Install production dependencies first so this layer is cached between code changes.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY . .

# The server listens on APP_PORT, then PORT, then 5000.
ENV PORT=8080
EXPOSE 8080

USER node
CMD ["node", "src/server.js"]
