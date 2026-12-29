# TEST SANDBOX ONLY (never merge)
FROM node:24-bookworm AS node
FROM mcr.microsoft.com/playwright/python:v1.49.0-noble
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=node /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && pip install --break-system-packages playwright==1.49.0 websockets
WORKDIR /app
COPY . .
RUN npm ci --omit=dev --no-audit --no-fund || true
CMD ["node","server.js"]
