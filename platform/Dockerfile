FROM node:26.15.0-bookworm-slim@sha256:4a5807762790d6e489c993634938788d597859e636be4c5219f4f3690119ba2f AS builder

ARG SOURCE_COMMIT
RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT || '')) process.exit(1)"

# 设置工作目录
WORKDIR /app

# 与工作区使用相同的 pnpm 版本
RUN npm install --global --allow-scripts=pnpm pnpm@12.29.0

# 复制根级工作区与前端依赖清单并安装依赖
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

RUN pnpm install --frozen-lockfile --filter "@hodor/web-*..." --filter platform-root

# 复制共享契约与前端源代码并构建三端应用
COPY packages/contracts ./packages/contracts
COPY platform ./platform
RUN pnpm --dir platform run build:combined

# Production stage
FROM nginx:1.30.8-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3

ARG SOURCE_COMMIT
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT

# 复制自定义 nginx 配置
COPY platform/nginx.conf /etc/nginx/templates/default.conf.template

# 从 builder 阶段复制三端构建产物
COPY --from=builder /app/platform/dist /usr/share/nginx/html

# 暴露端口
EXPOSE 80

# 启动 nginx
CMD ["nginx", "-g", "daemon off;"]
