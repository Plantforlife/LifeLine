# LifeLine 的服务器：发网页（手机、电脑各一套布局）、管登录、存一份数据给各台设备对。
# 用法看 README 的「手机、电脑一起用」

FROM node:24-bookworm-slim AS web
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build:web

FROM node:24-bookworm-slim
WORKDIR /app
COPY server/index.mjs server/auth.mjs server/data.mjs server/merge.mjs ./
COPY --from=web /src/dist-web ./public
# 数据放在 /data：先建好、交给 node 这个用户，挂上去的新卷才写得进去
RUN chmod -R a+rX /app && mkdir /data && chown node:node /data
USER node
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data PUBLIC_DIR=/app/public
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=4s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:8080/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "index.mjs"]
