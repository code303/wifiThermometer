# Build stage installs dependencies. It runs on the build machine even when cross-building
# (e.g. for a Raspberry Pi), which is safe because all dependencies are pure JavaScript.
FROM --platform=$BUILDPLATFORM node:22-alpine AS build
WORKDIR /usr/src/app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY . .

# Runtime stage contains only production artifacts
FROM node:22-alpine AS runtime
WORKDIR /usr/src/app
COPY --from=build /usr/src/app /usr/src/app
EXPOSE 3003
CMD ["node", "server.js"]
