#!/bin/sh
set -eu

fail() { printf 'Error: %s\n' "$*" >&2; exit 1; }
cd -- "$(dirname -- "$0")"
[ ! -e ./.incomplete ] || fail 'This package is incomplete. Build a new package first.'
[ -f ./bin/musicfs ] || fail 'bin/musicfs is missing. Extract the entire package first.'
[ -f ./web/index.html ] || fail 'web/index.html is missing. Build a complete package first.'
chmod +x ./bin/musicfs*
if [ ! -e ./configs/server.yaml ]; then
    [ -f ./configs/server.example.yaml ] || fail 'configs/server.example.yaml is missing.'
    cp ./configs/server.example.yaml ./configs/server.yaml
    printf '%s\n' 'Created configs/server.yaml. Select music directories in Web settings after startup.'
fi
[ -f ./configs/server.yaml ] || fail 'configs/server.yaml must be a regular file.'
if [ -z "${MUSICFS_ACCESS_TOKEN:-}" ]; then
    token_file=./configs/access-token.txt
    if [ ! -e "$token_file" ] && [ -f ./configs/admin-token.txt ]; then token_file=./configs/admin-token.txt; fi
    if [ ! -e "$token_file" ]; then
        MUSICFS_ACCESS_TOKEN=$(./bin/musicfs token) || fail 'Failed to generate an access token.'
        [ -n "$MUSICFS_ACCESS_TOKEN" ] || fail 'Token generation returned an empty value.'
        token_temp=$(umask 077; mktemp ./configs/.access-token.XXXXXX) || fail 'Cannot create a token file.'
        trap 'rm -f -- "$token_temp"' 0
        trap 'exit 1' 1 2 3 15
        printf '%s\n' "$MUSICFS_ACCESS_TOKEN" > "$token_temp" || fail 'Cannot save the access token.'
        ln -- "$token_temp" "$token_file" 2>/dev/null || [ -f "$token_file" ] || fail 'Cannot save the access token.'
        rm -f -- "$token_temp"
        trap - 0 1 2 3 15
    fi
    [ -f "$token_file" ] || fail 'Token file must be a regular file.'
    MUSICFS_ACCESS_TOKEN=$(cat "$token_file") || fail 'Cannot read the token file.'
    [ -n "$MUSICFS_ACCESS_TOKEN" ] || fail 'Token file is empty. Supply a valid access token.'
    printf 'Read your login token from %s\n' "$token_file"
fi
export MUSICFS_ACCESS_TOKEN
printf '%s\n' 'Default Web URL: http://127.0.0.1:8080 (use your configured address if changed).'
printf '%s\n' 'Keep this window open. Press Ctrl+C to stop MusicFS.'
exec ./bin/musicfs serve --config ./configs/server.yaml "$@"
