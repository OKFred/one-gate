FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS base
WORKDIR /app

FROM base AS setup
RUN npm install --global --allow-scripts=pnpm pnpm@12.29.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM setup AS dependencies
RUN pnpm install --prod --frozen-lockfile

FROM setup AS build
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm run build && test -s dist/admin/index.html

FROM base AS gateway
ARG SOURCE_COMMIT
RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT || '')) process.exit(1)"
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8080
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=build /app/dist/admin ./dist/admin
COPY package.json ./
COPY apps/api/src ./apps/api/src
COPY packages/contracts/catalog.ts ./packages/contracts/
USER node
EXPOSE 8080
CMD ["node", "apps/api/src/node.ts"]
