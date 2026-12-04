FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
ENV PORT=3000 DB_PATH=/data/transgoods.db NODE_ENV=production
VOLUME ["/data"]
EXPOSE 3000
USER node
CMD ["node", "--experimental-strip-types", "--experimental-sqlite", "--disable-warning=ExperimentalWarning", "src/server.ts"]
