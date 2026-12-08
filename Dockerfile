FROM node:24-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && install -d -o node -g node -m 0700 /app/data

COPY server.js ./
COPY src/ ./src/
COPY public/ ./public/

USER node
CMD ["node", "server.js"]
