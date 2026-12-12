#!/usr/bin/env bash
set -euo pipefail

deployer=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)/deploy.sh
test_root=$(mktemp -d)
trap 'rm -rf -- "$test_root"' EXIT
export TEST_ROOT="$test_root" REAL_NODE="$(command -v node)"
export FCA_DEPLOY_ROOT="$test_root/releases-root"
base="$FCA_DEPLOY_ROOT"
original="$test_root/fca32"
mkdir -p "$base/releases" "$original/backend/db" "$original/frontend/dist" "$test_root/bin"
printf '{"files":[{"name":"catalog.sqlite"}]}\n' > "$original/backend/db/catalog-release.json"
printf 'catalog fixture\n' > "$original/backend/db/catalog.sqlite"
ln -s "$original" "$base/current"

cat > "$test_root/bin/mock" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
case "${0##*/}" in
  git) printf '%s\trefs/heads/main\n' "$TEST_COMMIT" ;;
  sudo)
    [[ "$*" == '-n /usr/bin/systemctl restart fca32.service' ]]
    readlink -f "$FCA_DEPLOY_ROOT/current" >> "$TEST_ROOT/restarts"
    ;;
  node)
    if [[ "$1" == /usr/local/libexec/fca32-fetch-catalogs.mjs ]]; then
      [[ -f "$FCA_CATALOG_DIRECTORY/catalog.sqlite" && "$2" == --replace ]]
    else
      exec "$REAL_NODE" "$@"
    fi
    ;;
  curl)
    if [[ "${*: -1}" == */deployment.json ]]; then
      cat "$FCA_DEPLOY_ROOT/current/frontend/dist/deployment.json"
    elif [[ "${*: -1}" == */api/v1/health ]]; then
      [[ "$TEST_HEALTH" == ok ]]
      printf '{"status":"ok"}'
    else
      while (( $# > 1 )); do
        if [[ "$1" == -o ]]; then output=$2; fi
        shift
      done
      if [[ "$1" == *.sha256 && "$TEST_HEALTH" == unpublished ]]; then
        printf '404'
      else
        cp "$TEST_ROOT/assets/${1##*/}" "$output"
        if [[ "$1" == *.sha256 ]]; then printf '200'; fi
      fi
    fi
    ;;
  sleep) : ;;
esac
MOCK
chmod +x "$test_root/bin/mock"
for command in git sudo node curl sleep; do ln -s mock "$test_root/bin/$command"; done
export PATH="$test_root/bin:$PATH"

fixture() {
  local tree="$test_root/tree"
  mkdir -p "$tree/frontend/dist" "$tree/backend/db" "$tree/backend/src" "$test_root/assets"
  cp "$original/backend/db/catalog-release.json" "$tree/backend/db/"
  printf '{"commit":"%s"}\n' "$TEST_COMMIT" > "$tree/frontend/dist/deployment.json"
  touch "$tree/frontend/dist/index.html" "$tree/backend/src/app.mjs"
  tar -czf "$test_root/assets/fca32.tar.gz" -C "$tree" .
  (cd "$test_root/assets" && sha256sum fca32.tar.gz > fca32.tar.gz.sha256)
}

export TEST_COMMIT=1111111111111111111111111111111111111111 TEST_HEALTH=unpublished
bash "$deployer"
[[ $(readlink -f "$base/current") == "$original" && ! -e "$test_root/restarts" ]]

export TEST_HEALTH=ok
fixture
printf 'corrupt\n' >> "$test_root/assets/fca32.tar.gz"
if bash "$deployer"; then exit 1; fi
[[ $(readlink -f "$base/current") == "$original" && ! -e "$test_root/restarts" ]]

fixture
bash "$deployer"
good=$(readlink -f "$base/current")
[[ "$good" != "$original" && $(wc -l < "$test_root/restarts") -eq 1 ]]
[[ "$good/backend/db/catalog.sqlite" -ef "$original/backend/db/catalog.sqlite" ]]
bash "$deployer"
[[ $(wc -l < "$test_root/restarts") -eq 1 ]]

export TEST_COMMIT=2222222222222222222222222222222222222222 TEST_HEALTH=fail
fixture
if bash "$deployer"; then exit 1; fi
[[ $(readlink -f "$base/current") == "$good" && $(cat "$base/failed") == "$TEST_COMMIT" ]]
[[ $(tail -n 1 "$test_root/restarts") == "$good" && $(wc -l < "$test_root/restarts") -eq 3 ]]
bash "$deployer"
[[ $(wc -l < "$test_root/restarts") -eq 3 ]]
printf 'Deployment tests passed for missing releases, invalid checksums, catalog reuse, HTTPS checks, and rollback.\n'
