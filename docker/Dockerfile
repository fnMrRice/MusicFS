FROM docker.io/library/node:26.3.1-alpine AS web
WORKDIR /build/web
COPY web/package.json web/package-lock.json ./
RUN npm install --global npm@11.16.0 --no-audit --no-fund \
    && npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM docker.io/library/golang:1.26.9-alpine AS server
ENV CGO_ENABLED=0 GOWORK=off
WORKDIR /build/server
COPY server/go.mod server/go.sum ./
COPY server/sdk/go.mod server/sdk/go.sum ./sdk/
COPY server/plugins/source/online/go.mod server/plugins/source/online/go.sum ./plugins/source/online/
RUN go mod download
COPY server/ ./
# 正式发布时可传入 Server 的 scripts/pluginversions 输出。
ARG MUSICFS_PLUGIN_LDFLAGS
RUN go build -mod=readonly -trimpath -buildvcs=false -ldflags="-s -w ${MUSICFS_PLUGIN_LDFLAGS}" \
    -o /out/musicfs ./src/app/musicfs

FROM docker.io/library/alpine:3.23
RUN apk add --no-cache ca-certificates curl ffmpeg openssl \
    && addgroup -S -g 10001 musicfs \
    && adduser -S -D -H -u 10001 -G musicfs -h /data musicfs \
    && mkdir -p /data/config /music/local /music/albums /music/asmr /music/radio /music/online \
    && chown -R musicfs:musicfs /data /music/online
COPY --from=server /out/musicfs /usr/local/bin/musicfs
COPY --from=web /build/web/dist/ /web/
COPY server/LICENSE /opt/musicfs/licenses/server
COPY web/LICENSE /opt/musicfs/licenses/web
COPY docker/server.yaml /opt/musicfs/server.yaml
COPY --chmod=0555 docker/entrypoint.sh /usr/local/bin/musicfs-entrypoint
ENV HOME=/data
WORKDIR /data
USER musicfs:musicfs
EXPOSE 8443
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s \
    CMD curl -fsS --max-time 4 --cacert /data/config/tls/server.crt https://localhost:8443/api/v1/health/ready >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/musicfs-entrypoint"]
CMD ["serve", "--config", "/data/config/server.yaml"]
