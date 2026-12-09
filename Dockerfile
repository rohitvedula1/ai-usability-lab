FROM node:22-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    NODE_ENV=production \
    DATA_DIR=/tmp/aul-data \
    DOCKER=1 \
    PORT=3000 \
    USE_CASE_CONCURRENCY=1

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci \
  && npx playwright install --with-deps chromium \
  && mkdir -p /tmp/aul-data

COPY . .
RUN npm run build \
  && chown -R node:node /app /tmp/aul-data /ms-playwright

USER node
EXPOSE 3000
CMD ["npm", "start"]
