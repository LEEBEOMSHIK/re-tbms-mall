ARG NODE_IMAGE=node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
FROM ${NODE_IMAGE} AS build

ENV NEXT_TELEMETRY_DISABLED=1 MALL_DEPLOYMENT=production MALL_STANDALONE=1
WORKDIR /srv/mall/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/next.config.ts apps/web/tsconfig.json ./
COPY apps/web/src/ ./src/
COPY apps/web/public/ ./public/
COPY apps/web/guide-assets/ ./guide-assets/
COPY workboard.md ../../workboard.md
RUN npm run build

FROM ${NODE_IMAGE}
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 MALL_DEPLOYMENT=production HOSTNAME=0.0.0.0 PORT=3100
WORKDIR /srv/mall
COPY --from=build --chown=node:node /srv/mall/apps/web/.next/standalone/ ./
COPY --from=build --chown=node:node /srv/mall/apps/web/.next/static/ ./apps/web/.next/static/
COPY --from=build --chown=node:node /srv/mall/apps/web/public/ ./apps/web/public/
COPY --from=build --chown=node:node /srv/mall/apps/web/guide-assets/ ./apps/web/guide-assets/
COPY --from=build /srv/mall/workboard.md ./workboard.md
USER node
EXPOSE 3100
HEALTHCHECK --interval=20s --timeout=3s CMD ["node", "-e", "fetch('http://127.0.0.1:3100/login').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"]
CMD ["node", "apps/web/server.js"]
