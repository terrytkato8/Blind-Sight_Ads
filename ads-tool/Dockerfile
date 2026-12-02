# Kato.8 Ads: the API server, the console (/console/) and the dashboard (/), in one container.
# Data (SQLite database and uploaded files) lives on the volume mounted at /data.
FROM node:24-slim AS build
WORKDIR /app
COPY backend/package*.json backend/
COPY console/package*.json console/
COPY dashboard/package*.json dashboard/
RUN cd backend && npm ci && cd ../console && npm ci && cd ../dashboard && npm ci
COPY backend backend
COPY console console
COPY dashboard dashboard
COPY tv tv
RUN cd console && npm run build && cd ../dashboard && npm run build && cd ../backend && npx tsc --noEmit

FROM node:24-slim
WORKDIR /app
COPY --from=build /app/backend backend
COPY --from=build /app/console/src console/src
COPY --from=build /app/console/dist console/dist
COPY --from=build /app/console/package.json console/package.json
COPY --from=build /app/dashboard/dist dashboard/dist
COPY --from=build /app/tv tv
ENV NODE_ENV=production HOST=0.0.0.0 PORT=8787 ADS_DB_PATH=/data/ads.db ADS_ASSET_DIR=/data/assets ADS_DEV_TOKENS=0 ADS_DEMO=0 CONSOLE_SEED=empty
VOLUME /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# Start from backend/ so Node finds tsx in backend/node_modules.
WORKDIR /app/backend
CMD ["node", "--import", "tsx", "src/server.ts"]
