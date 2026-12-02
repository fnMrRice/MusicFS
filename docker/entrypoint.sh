#!/bin/sh
set -eu

if [ "${1:-}" != serve ]; then
    exec musicfs "$@"
fi

if [ ! -d /music/online ] || [ ! -w /music/online ] || [ ! -x /music/online ]; then
    echo 'Mount a writable directory at /music/online for the MusicFS online cache (UID/GID 10001).' >&2
    exit 1
fi

umask 077
config=/data/config
mkdir -p "$config"
stage=$(mktemp -d "$config/.init.XXXXXX")
trap 'rm -rf "$stage"' EXIT

# Publish complete files on the state volume, also when two starts overlap.
if [ ! -f "$config/server.yaml" ]; then
    cp /opt/musicfs/server.yaml "$stage/server.yaml"
    ln "$stage/server.yaml" "$config/server.yaml" || [ -f "$config/server.yaml" ]
fi
mkdir -p /data/plugin-config
ffmpeg_config=musicfs.plugin.decoder.ffmpeg.yaml
if [ ! -f "/data/plugin-config/$ffmpeg_config" ]; then
    cp "/opt/musicfs/$ffmpeg_config" "$stage/$ffmpeg_config"
    ln "$stage/$ffmpeg_config" "/data/plugin-config/$ffmpeg_config" || [ -f "/data/plugin-config/$ffmpeg_config" ]
fi
if [ ! -f "$config/admin-token" ]; then
    musicfs token > "$stage/admin-token"
    ln "$stage/admin-token" "$config/admin-token" || [ -f "$config/admin-token" ]
fi
if [ ! -d "$config/tls" ]; then
    mkdir "$stage/tls"
    openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -noenc -sha256 \
        -days 365 -subj /CN=localhost -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' \
        -addext 'basicConstraints=critical,CA:FALSE' -addext 'extendedKeyUsage=serverAuth' \
        -keyout "$stage/tls/server.key" -out "$stage/tls/server.crt"
    mv -T "$stage/tls" "$config/tls" || [ -d "$config/tls" ]
fi
if [ ! -s "$config/tls/server.crt" ] || [ ! -s "$config/tls/server.key" ]; then
    echo "Missing TLS certificate or key in $config/tls." >&2
    exit 1
fi

MUSICFS_ACCESS_TOKEN=$(cat "$config/admin-token")
# Both server credential names refer to the same persisted login token.
export MUSICFS_ACCESS_TOKEN MUSICFS_ADMIN_TOKEN="$MUSICFS_ACCESS_TOKEN"
rm -rf "$stage"
trap - EXIT
exec musicfs "$@"
