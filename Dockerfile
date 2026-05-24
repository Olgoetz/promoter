FROM node:20-alpine AS builder

WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-alpine

# OpenShift runs containers as arbitrary non-root UIDs.
# Ensure the app directory and npm cache are writable by any UID in root group.
RUN addgroup -g 1001 appgroup && \
    adduser -u 1001 -G appgroup -D appuser

WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist

# Make app dir group-writable for OpenShift's arbitrary UID (which is in root group)
RUN chgrp -R 0 /app && chmod -R g=u /app

# Run as non-root (OpenShift will override this with a random UID, but this
# ensures the image also works outside OpenShift without running as root)
USER 1001

EXPOSE 3000

CMD ["node", "node_modules/.bin/probot", "run", "./dist/index.js"]
