# Trade Notes — zero runtime dependencies, so no npm install step is needed.
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package.json ./
COPY src ./src
COPY public ./public
RUN mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
# CENTAUR_API_KEY comes from the environment (fly secrets / docker -e), never baked into the image.
CMD ["node", "src/server.js"]
