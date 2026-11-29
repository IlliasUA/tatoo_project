FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/build ./
RUN npm ci --omit=dev
RUN mkdir -p /app/storage/contact && chown -R node:node /app/storage
USER node
EXPOSE 3333
CMD ["sh", "-c", "node ace migration:run --force && node bin/server.js"]
