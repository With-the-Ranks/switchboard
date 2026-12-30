### Dependency Cacher
### -------------------------
FROM node:24.24.0-alpine AS deps

# To prevent cache invalidation from changes in fields other than dependencies
# https://stackoverflow.com/a/59606373
COPY package.json /tmp
RUN node -e "const { dependencies, devDependencies, resolutions } = require('/tmp/package.json'); require('fs').writeFileSync('/tmp/deps.json', JSON.stringify({ dependencies, devDependencies, resolutions }))"


### Fat Build
### -------------------------
FROM node:24.24.0-alpine AS builder

WORKDIR /usr/numbers

# Cache dependencies
COPY --from=deps /tmp/deps.json ./package.json
COPY yarn.lock ./
RUN yarn install --frozen-lockfile && yarn cache clean

# Copy application codebase
COPY . .
RUN yarn run build


### Slim Deploy
### -------------------------
FROM node:24.24.0-alpine

WORKDIR /usr/numbers

# Install and cache production dependencies
COPY --from=deps /tmp/deps.json ./package.json
COPY yarn.lock ./
RUN yarn install --production --frozen-lockfile && yarn cache clean

# Copy only the built source
COPY --from=builder /usr/numbers/dist ./dist

ENV NODE_ENV="production"

COPY package.json database.json ./
COPY migrations ./migrations
COPY lua ./lua

# Run production compiled code
EXPOSE 3000
CMD [ "node", "./dist/src/server.js" ]
