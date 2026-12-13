#!/usr/bin/env bash
# build.sh <Startup.blend> <TA2.csv> <blender dir> <out dir>: the body map's model (runner.glb and
# structures.json) from Z-Anatomy, in Docker. README.md says where the three inputs come from.
# Writes <out dir>/runner.glb, structures.json, verify.json, and what it went through: build.log,
# stats.json, uncompressed.glb, tools/ (glTF Transform, installed once, the only step on the network).

set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
BLEND=$(realpath "$1")
TA2=$(realpath "$2")
BLENDER=$(realpath "$3")
mkdir -p "$4/tools"
OUT=$(realpath "$4")
IMAGE=health-anatomy-blender:local
NODE=node:26.15.0-slim
USER_ID=$(id -u)
GROUP_ID=$(id -g)
AS="${USER_ID}:${GROUP_ID}"

# What Blender's Linux build needs to start without a display
if ! docker image inspect "${IMAGE}" >/dev/null 2>&1; then
  docker build -q -t "${IMAGE}" - <<'DOCKERFILE'
FROM debian:bookworm-slim
# cspell:disable-next-line -- Debian's package names
RUN apt-get update && apt-get install -y --no-install-recommends libx11-6 libxi6 libxxf86vm1 libxfixes3 libxrender1 libgl1 libegl1 libxkbcommon0 libsm6 libice6 libglu1-mesa libxext6 libgomp1 libwayland-client0 libdecor-0-0 && rm -rf /var/lib/apt/lists/*
DOCKERFILE
fi

# 1. The meshes and the catalog. The .blend's own scripts never run and the container has no
#    network; 9 GB is a ceiling for the host's sake, the build peaks under 4.
if ! docker run --rm --network none --memory 9g --memory-swap 9g -u "${AS}" -e HOME=/tmp \
  -e PYTHONUNBUFFERED=1 -v "${BLENDER}":/opt/blender:ro -v "${BLEND}":/src/Startup.blend:ro \
  -v "${TA2}":/src/TA2.csv:ro -v "${HERE}":/scripts:ro \
  -v "${HERE}/../../src/strength/structures.ts":/src/structures.ts:ro -v "${OUT}":/out \
  "${IMAGE}" /opt/blender/blender -b --factory-startup --disable-autoexec --python-exit-code 1 \
  --python /scripts/build.py -- /src/Startup.blend /scripts/defs.py /src/structures.ts \
  /src/TA2.csv /out/uncompressed.glb /out/structures.json /out/stats.json 2500 0.3 \
  >"${OUT}/build.log" 2>&1; then
  tail -5 "${OUT}/build.log" | cut -c1-2000 >&2
  exit 1
fi
grep -E "^BUILD OK|not in structures.ts" "${OUT}/build.log"

# 2. Compressed, then read back as the page reads it
if [[ ! -d "${OUT}/tools/node_modules" ]]; then
  docker run --rm -u "${AS}" -e HOME=/tmp -v "${OUT}/tools":/tools -w /tools "${NODE}" \
    npm install --no-fund --no-audit --silent @gltf-transform/cli@4.5.1 \
    @gltf-transform/core@4.5.1 @gltf-transform/extensions@4.5.1 meshoptimizer@1.3.0
fi
cp "${HERE}/verify.mjs" "${OUT}/tools/"
node_run() {
  docker run --rm --network none -u "${AS}" -e HOME=/tmp -v "${OUT}":/out -w /out "${NODE}" \
    node "$@"
}
node_run tools/node_modules/@gltf-transform/cli/bin/cli.js meshopt uncompressed.glb runner.glb \
  --level high >>"${OUT}/build.log" 2>&1
if ! node_run tools/verify.mjs runner.glb structures.json >"${OUT}/verify.json"; then
  echo "the model does not match its catalog: ${OUT}/verify.json" >&2
  exit 1
fi
sha256sum "${OUT}/runner.glb" "${OUT}/structures.json"
