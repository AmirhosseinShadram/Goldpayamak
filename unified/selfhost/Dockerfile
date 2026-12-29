FROM node:24-bookworm-slim
WORKDIR /app
COPY web-app ./web-app
COPY selfhost ./selfhost
RUN node selfhost/build.mjs && mkdir -p /app/state && chown node:node /app/state
USER node
ENV NODE_ENV=production GP_DB=/app/state/goldpayamak.sqlite PORT=8080
EXPOSE 8080
CMD ["node","selfhost/server.mjs"]
