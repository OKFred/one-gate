FROM node:24.16.0-bookworm-slim@sha256:2c87ef9bd3c6a3bd4b472b4bec2ce9d16354b0c574f736c476489d09f560a203

ARG SOURCE_COMMIT
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT
RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT || '')) process.exit(1)"

# 设置工作目录
WORKDIR /app

# 启用 corepack 并锁定 pnpm 版本
RUN npm install --global pnpm@11.5.0

# 复制根级工作区与后端依赖清单并安装依赖
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY packages/contracts/package.json ./packages/contracts/
COPY server/package.json ./server/
COPY server/apps/server/package.json ./server/apps/server/
COPY server/packages/core/package.json ./server/packages/core/
COPY server/packages/admin/package.json ./server/packages/admin/
COPY server/packages/enterprise/package.json ./server/packages/enterprise/
COPY server/packages/personal/package.json ./server/packages/personal/
COPY platform/package.json ./platform/
COPY platform/packages/ui/package.json ./platform/packages/ui/
COPY platform/apps/admin/package.json ./platform/apps/admin/
COPY platform/apps/enterprise/package.json ./platform/apps/enterprise/
COPY platform/apps/personal/package.json ./platform/apps/personal/

RUN pnpm install --frozen-lockfile --filter "@hodor/server..." --filter rbac-monorepo-root

# 复制共享契约与后端源代码并构建
COPY packages/contracts ./packages/contracts
COPY server ./server
RUN pnpm --filter @hodor/contracts build && \
    pnpm --dir server run build

WORKDIR /app/server/apps/server

EXPOSE 8787

# 执行启动命令
CMD ["node", "--env-file=/run/secrets/onegate.env", "./dist/apps/server/src/node.js"]
