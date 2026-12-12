#!/usr/bin/env bash
# PRD-13 FR-8: the files attached to a GitHub Release, written to dist/release/<version>/.
#   bash scripts/release-assets.sh v1.0.0
# - SBOMs (SPDX JSON) from Syft, pinned by digest (docs/VERSIONS.md): one for the source tree (every
#   lockfile and pom) and one per default image, built from the current checkout by `make up`.
#   Syft reads `docker save` archives, so it never gets the Docker socket, and it runs with no
#   network, read-only, as this user.
# - SHA256SUMS over every file in the folder, so a download can be checked with `shasum -c`.
# The worker-cloud image (opt-in BrowserStack SDK, N44) is not part of the default release.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${1:?usage: release-assets.sh <version, e.g. v1.0.0>}
SYFT=anchore/syft@sha256:e97e20b6e6d1699c60296b66ab337941724f9bd06ac279d893eda89601fc4b2a
IMAGES=(api worker web demo-shop)
OUT="dist/release/$VERSION"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT" "$WORK/tmp"  # Syft unpacks image layers here (the worker image is ~4 GiB)

syft() {
  docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --user "$(id -u):$(id -g)" --tmpfs /tmp:size=64m,mode=1777 -e HOME=/tmp -e TMPDIR=/work/tmp \
    -e SYFT_CHECK_FOR_APP_UPDATE=false \
    -v "$PWD:/src:ro" -v "$WORK:/work" "$SYFT" "$@"
}

echo "source tree"
# The committed tree only: no node_modules, .env or build output.
mkdir -p "$WORK/source"
git archive --format=tar HEAD | tar -x -C "$WORK/source"
syft "dir:/work/source" -o "spdx-json=/work/testgrid-$VERSION-source.spdx.json" -q
rm -rf "$WORK/source"

for image in "${IMAGES[@]}"; do
  ref="testgrid/$image:dev"
  echo "$ref ($(docker image inspect --format '{{.Id}}' "$ref"))"
  docker save "$ref" -o "$WORK/$image.tar"
  syft "docker-archive:/work/$image.tar" -o "spdx-json=/work/testgrid-$VERSION-$image.spdx.json" -q
  rm "$WORK/$image.tar"
done

mv "$WORK"/*.spdx.json "$OUT/"
(cd "$OUT" && rm -f SHA256SUMS && shasum -a 256 -- * > SHA256SUMS && cat SHA256SUMS)
du -sh "$OUT"/* | sed 's/^/  /'
