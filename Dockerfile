# Trade Notes — zero runtime dependencies, so no npm install step is needed.
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 SNAPSHOT_PATH=/data/snapshot.json
WORKDIR /app
RUN apk add --no-cache su-exec
COPY package.json ./
COPY src ./src
COPY public ./public
EXPOSE 8080
# /data is a Fly volume (mounted as root): fix ownership, then drop to the unprivileged node user.
# CENTAUR_API_KEY comes from the environment (fly secrets / docker -e), never baked into the image.
CMD ["sh", "-c", "mkdir -p /data && chown node:node /data && exec su-exec node node src/server.js"]
