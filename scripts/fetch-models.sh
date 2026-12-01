#!/usr/bin/env bash
# Fetch the model weights from their private release and verify each one.
#
#   MODELS_GITHUB_TOKEN=<read-only token> bash scripts/fetch-models.sh
#
# Run at build time by BOTH Render services (render.yaml). The inference service
# needs the files to serve; the web service needs them because model governance
# fingerprints the artifact on its own disk before letting a modality serve
# (server/model-fingerprint.ts) — without a copy, every modality reads 'unknown'
# and every scan is refused.
#
# The weights are not in the application repository: it is public, and they are
# not to be published. They live as release assets in a PRIVATE repository, and
# inference/models.manifest pins each one by asset id AND full SHA-256. A file
# whose hash differs is refused and the build fails. That is deliberate: a
# deployment serving an unmeasured model must not come up at all.
#
# Needs only bash, curl and sha256sum. Idempotent: a file already present with
# the right hash is left alone.
set -euo pipefail

: "${MODELS_GITHUB_TOKEN:?MODELS_GITHUB_TOKEN is not set: a read-only token for the private models repository is required}"
REPO="${MODELS_REPO:-Letlhogonolog8/HealthAiAssist-models}"
MANIFEST="${MODELS_MANIFEST:-inference/models.manifest}"

[ -f "$MANIFEST" ] || { echo "fetch-models: manifest $MANIFEST not found" >&2; exit 1; }

fetched=0
kept=0
while read -r asset sha dest || [ -n "${asset:-}" ]; do
  case "${asset:-}" in ''|'#'*) continue ;; esac

  if [ -f "$dest" ] && [ "$(sha256sum "$dest" | cut -d' ' -f1)" = "$sha" ]; then
    echo "fetch-models: ${dest} already present, ${sha:0:12} verified"
    kept=$((kept + 1))
    continue
  fi

  mkdir -p "$(dirname "$dest")"
  # The asset endpoint redirects to signed storage. curl -L follows it and, by
  # default, does not forward the Authorization header to the other host.
  curl -fsSL --retry 3 --retry-delay 2 \
    -H "Authorization: Bearer ${MODELS_GITHUB_TOKEN}" \
    -H "Accept: application/octet-stream" \
    -o "${dest}.part" \
    "https://api.github.com/repos/${REPO}/releases/assets/${asset}"

  actual="$(sha256sum "${dest}.part" | cut -d' ' -f1)"
  if [ "$actual" != "$sha" ]; then
    rm -f "${dest}.part"
    echo "fetch-models: REFUSED ${dest}: SHA-256 ${actual} is not the measured ${sha}" >&2
    exit 1
  fi
  mv "${dest}.part" "$dest"
  echo "fetch-models: fetched ${dest}, ${sha:0:12} verified"
  fetched=$((fetched + 1))
done < "$MANIFEST"

echo "fetch-models: ${fetched} fetched, ${kept} already present, all hashes verified"
