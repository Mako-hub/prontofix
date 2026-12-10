FROM node:22-alpine AS builder
WORKDIR /app
COPY client/package*.json client/
RUN cd client && npm ci
COPY client/ client/
RUN cd client && npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV TRUST_PROXY=true
ENV ALLOW_DESKTOP_CLIENTS=true
ENV PRONTOFIX_DATA_DIR=/data
COPY package*.json ./
RUN npm ci --omit=dev
COPY server/ server/
COPY --from=builder /app/client/dist client/dist
RUN mkdir -p /data && chown -R node:node /data /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/health || exit 1
CMD ["node", "server/index.js"]
