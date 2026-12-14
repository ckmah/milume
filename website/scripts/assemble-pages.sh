#!/usr/bin/env bash
# Assemble GitHub Pages artifact: landing -> site/, Zensical -> site/docs/.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
WEBSITE="${ROOT}/website"
OUT="${ROOT}/site"

(
  cd "${WEBSITE}"
  if [[ "${MILUME_DEPS_READY_WEBSITE:-}" == "1" ]]; then
    echo "assemble-pages: website/node_modules already installed (CI cache), skipping npm ci"
  elif [[ -f package-lock.json ]]; then
    npm ci
  else
    npm install
  fi
  npm run build:hero
)

CF_BEACON_TOKEN="${CF_BEACON_TOKEN:-}"
uv run --directory "${ROOT}" python "${WEBSITE}/scripts/cf_beacon.py" --zensical-partial

rm -rf "${OUT}"
mkdir -p "${OUT}"

LOGO_SRC="${ROOT}/assets/logo"
for dest in "${WEBSITE}/content/assets/logo" "${WEBSITE}/landing/assets/logo"; do
  mkdir -p "${dest}"
  cp -a \
    "${LOGO_SRC}/milume-mark.svg" \
    "${LOGO_SRC}/favicon.svg" \
    "${LOGO_SRC}/favicon.ico" \
    "${LOGO_SRC}/milume-icon-light.svg" \
    "${LOGO_SRC}/milume-icon-dark.svg" \
    "${LOGO_SRC}/wordmark-light.svg" \
    "${LOGO_SRC}/wordmark-dark.svg" \
    "${dest}/"
done

cp -a "${WEBSITE}/landing/." "${OUT}/"
uv run --directory "${ROOT}" python "${WEBSITE}/scripts/cf_beacon.py" --landing "${OUT}/index.html"
touch "${OUT}/.nojekyll"

uv run --directory "${ROOT}" python -m pytest \
  "${WEBSITE}/scripts/test_agent_md_format.py" \
  "${WEBSITE}/scripts/test_api_reference_codegen.py" \
  "${WEBSITE}/scripts/test_cf_beacon.py" \
  "${WEBSITE}/scripts/test_docs_redirects.py" \
  -q
uv run --directory "${ROOT}" python "${WEBSITE}/scripts/sync-api-docs.py"

rm -rf "${WEBSITE}/dist"
(
  cd "${WEBSITE}"
  uv run zensical build --clean
)

mkdir -p "${OUT}/docs"
cp -a "${WEBSITE}/dist/." "${OUT}/docs/"

# verify_*.py execute the recipe notebooks, which construct the widget.
(
  cd "${ROOT}/frontend"
  if [[ "${MILUME_DEPS_READY_FRONTEND:-}" == "1" ]]; then
    echo "assemble-pages: frontend/node_modules already installed, skipping npm ci"
  elif [[ ! -d node_modules ]]; then
    npm ci
  fi
  npm run build
)

uv run --directory "${ROOT}" python "${ROOT}/scripts/lint_recipe_prose.py"
uv run --directory "${ROOT}" python "${ROOT}/scripts/verify_squidpy_color.py"
uv run --directory "${ROOT}" python "${ROOT}/scripts/verify_squidpy_svg.py"

uv run --directory "${ROOT}" python "${WEBSITE}/scripts/docs_redirects.py" "${OUT}"

uv run --directory "${ROOT}" python "${WEBSITE}/scripts/agent-index.py"
uv run --directory "${ROOT}" python "${WEBSITE}/scripts/check_molab_links.py" "${OUT}"
uv run --directory "${ROOT}" python "${WEBSITE}/scripts/check-agent-md.py" "${OUT}"

echo "Assembled Pages site at ${OUT}"
