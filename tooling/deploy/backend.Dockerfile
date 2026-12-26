FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS source

ARG SOURCE_COMMIT
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT
RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT || '')) process.exit(1)"

# 设置工作目录
WORKDIR /app

# 与工作区使用相同的 pnpm 版本
RUN npm install --global --allow-scripts=pnpm pnpm@12.29.0

# 复制根级工作区与后端依赖清单并安装依赖
COPY .npmrc package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/contracts/package.json ./packages/contracts/
COPY apps/admin/package.json ./apps/admin/
COPY apps/enterprise/package.json ./apps/enterprise/
COPY apps/personal/package.json ./apps/personal/
COPY packages/client/package.json ./packages/client/
COPY packages/ui/package.json ./packages/ui/
COPY apps/api/package.json ./apps/api/
COPY packages/admin/package.json ./packages/admin/
COPY packages/core/package.json ./packages/core/
COPY packages/enterprise/package.json ./packages/enterprise/
COPY packages/personal/package.json ./packages/personal/

RUN --mount=type=secret,id=gh_packages_token,required=false \
    if [ -s /run/secrets/gh_packages_token ]; then \
      printf '//npm.pkg.github.com/:_authToken=%s\n' "$(tr -d '\r\n' < /run/secrets/gh_packages_token)" > /root/.npmrc; \
    fi && \
    pnpm install --frozen-lockfile && \
    rm -f /root/.npmrc
COPY packages ./packages
RUN pnpm contracts:build

# 显式指定 --target bootstrap 才构建数据库工具。默认只预览迁移，不写库。
FROM source AS bootstrap
COPY tsconfig.backend.json ./
COPY apps/api/postgresql-migrations/*.sql ./apps/api/postgresql-migrations/
COPY tooling/backend/postgresql/generate.ts tooling/backend/postgresql/schema.ts \
     tooling/backend/postgresql/migrate.ts tooling/backend/postgresql/personal-auth.ts \
     tooling/backend/postgresql/seed.ts ./tooling/backend/postgresql/
ENV TSX_TSCONFIG_PATH=/app/tsconfig.backend.json TSX_DISABLE_CACHE=1
USER node
RUN node --import tsx --input-type=module -e "await import('./tooling/backend/postgresql/seed.ts')"
ENTRYPOINT ["node", "--env-file=/run/secrets/onegate-bootstrap.env", "--import", "tsx"]
CMD ["tooling/backend/postgresql/migrate.ts"]

FROM source AS runtime
COPY apps/api ./apps/api
RUN pnpm build:api
RUN mkdir -p /var/lib/onegate-media && chown node:node /var/lib/onegate-media && chmod 700 /var/lib/onegate-media
WORKDIR /app/apps/api
EXPOSE 8787

# 执行启动命令
CMD ["node", "--env-file=/run/secrets/onegate.env", "./dist/apps/api/src/node.js"]
