FROM node:26.15.1-bookworm-slim@sha256:91800df00693b328158b9ed5ed77eb28d63afdba500fed37789eed57dc17e214 AS builder

ARG SOURCE_COMMIT
ARG ONEGATE_RELEASE
RUN node -e "if (!/^[a-f0-9]{40}$/.test(process.env.SOURCE_COMMIT || '')) process.exit(1)"

# 设置工作目录
WORKDIR /app

# 与工作区使用相同的 pnpm 版本
RUN npm install --global --allow-scripts=pnpm pnpm@12.29.0

# 复制根级工作区与前端依赖清单并安装依赖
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
COPY apps ./apps
COPY public ./public
COPY tooling/frontend ./tooling/frontend
ARG VITE_OFFLINE_ICONS=1
RUN pnpm build:combined

# Production stage
FROM nginx:1.30.8-alpine@sha256:8eb04fe3b385090e9aa02961f77398ad09b6bf33ab07f6669a5bb7acce22c0d3

ARG SOURCE_COMMIT
LABEL org.opencontainers.image.revision=$SOURCE_COMMIT
ENV SOURCE_COMMIT=$SOURCE_COMMIT

# 复制自定义 nginx 配置
COPY tooling/deploy/nginx.conf /etc/nginx/templates/default.conf.template

# 从 builder 阶段复制三端构建产物
COPY --from=builder /app/dist/web /usr/share/nginx/html

# 暴露端口
EXPOSE 80

# 启动 nginx
CMD ["nginx", "-g", "daemon off;"]
