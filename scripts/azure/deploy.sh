#!/usr/bin/env bash
set -euo pipefail
umask 077

repository=https://github.com/FearSmoker/FCa32
site=fca32.games
base="${FCA_DEPLOY_ROOT:-$HOME/fca32-releases}"
current="$base/current"
failed="$base/failed"

exec 9>"$base/deploy.lock"
flock -n 9 || exit 0

main_commit() {
  local ref
  ref=$(git ls-remote --exit-code "$repository.git" refs/heads/main) || return
  printf '%s' "${ref%%[[:space:]]*}"
}

commit=$(main_commit)
[[ "$commit" =~ ^[0-9a-f]{40}$ ]]
expected=$(printf '{"commit":"%s"}' "$commit")
previous=$(readlink -f "$current")
[[ -d "$previous/backend" ]]
if [[ $(cat "$previous/frontend/dist/deployment.json" 2>/dev/null || true) == "$expected" ||
      $(cat "$failed" 2>/dev/null || true) == "$commit" ]]; then
  exit 0
fi

stage=$(mktemp -d "$base/.staging.XXXXXX")
switched=false

switch_release() {
  ln -sfnT -- "$1" "$stage/current" && mv -Tf -- "$stage/current" "$current"
}

cleanup() {
  local result=$?
  if "$switched"; then
    printf 'Deployment %s failed. Restoring %s\n' "$commit" "$previous" >&2
    if switch_release "$previous" && sudo -n /usr/bin/systemctl restart fca32.service; then
      printf '%s\n' "$commit" > "$failed"
    else
      printf 'Automatic rollback failed. Inspect systemctl status fca32.service.\n' >&2
    fi
  fi
  rm -rf -- "$stage"
  exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

source="$repository/releases/download/deploy-$commit"
status=$(curl -sS -L --connect-timeout 10 --max-time 30 -w '%{http_code}' \
  -o "$stage/checksum" "$source/fca32.tar.gz.sha256")
if [[ "$status" == 404 ]]; then
  exit 0 # The test and build workflow has not published this commit yet.
fi
if [[ "$status" != 200 ]]; then
  printf 'GitHub returned HTTP %s for the deployment checksum.\n' "$status" >&2
  exit 1
fi

read -r checksum _ < "$stage/checksum"
[[ "$checksum" =~ ^[0-9a-f]{64}$ ]]
curl -fsSL --connect-timeout 10 --max-time 180 --retry 2 \
  -o "$stage/fca32.tar.gz" "$source/fca32.tar.gz"
(cd "$stage" && printf '%s  fca32.tar.gz\n' "$checksum" | sha256sum --check --status)
mkdir "$stage/release"
tar -xzf "$stage/fca32.tar.gz" --no-same-owner -C "$stage/release"
[[ $(cat "$stage/release/frontend/dist/deployment.json") == "$expected" ]]
[[ -f "$stage/release/frontend/dist/index.html" && -f "$stage/release/backend/src/app.mjs" ]]

# Catalogs are read-only. Reuse the active files when the pinned manifest matches.
manifest=backend/db/catalog-release.json
if cmp -s "$previous/$manifest" "$stage/release/$manifest"; then
  catalogs=$(node -e '
    const fs = require("node:fs");
    for (const {name} of JSON.parse(fs.readFileSync(process.argv[1])).files) {
      if (!/^[-A-Za-z0-9_]+\.sqlite$/.test(name)) throw new Error("Invalid catalog filename");
      console.log(name);
    }
  ' "$stage/release/$manifest")
  while IFS= read -r catalog; do
    if [[ -f "$previous/backend/db/$catalog" ]]; then
      ln -- "$previous/backend/db/$catalog" "$stage/release/backend/db/$catalog"
    fi
  done <<< "$catalogs"
fi
FCA_CATALOG_DIRECTORY="$stage/release/backend/db" node /usr/local/libexec/fca32-fetch-catalogs.mjs --replace

# Leave the running version alone when another push arrives during preparation.
[[ $(main_commit) == "$commit" ]] || exit 0
release=$(mktemp -d "$base/releases/$commit.XXXXXX")
mv -T -- "$stage/release" "$release"
switched=true
switch_release "$release"
sudo -n /usr/bin/systemctl restart fca32.service

https() {
  curl -fsS --resolve "$site:443:127.0.0.1" --max-time 4 "https://$site/$1" 2>/dev/null
}

for attempt in {1..30}; do
  if [[ $(https deployment.json) == "$expected" && $(https api/v1/health) == '{"status":"ok"}' ]]; then
    switched=false
    rm -f -- "$failed"
    printf 'FCa32 is serving %s over HTTPS.\n' "$commit"
    # Keep the live release and its rollback copy. The original checkout lives outside this directory.
    for old in "$base"/releases/*; do
      if [[ -d "$old" && "$old" != "$release" && "$old" != "$previous" ]]; then
        rm -rf -- "$old"
      fi
    done
    exit 0
  fi
  sleep 2
done

printf 'The deployment did not become healthy over local HTTPS.\n' >&2
exit 1
