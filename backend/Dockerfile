FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends libheif-examples ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /app/build ./
RUN npm ci --omit=dev
RUN mkdir -p /app/storage/contact /app/storage/studio /app/site-state && chown -R node:node /app/storage /app/site-state
USER node
EXPOSE 3333
CMD ["sh", "-c", "node ace migration:run --force && node bin/server.js"]
