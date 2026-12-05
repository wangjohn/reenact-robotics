#!/usr/bin/env bash
# Fetches the UR5e arm model (BSD-3-Clause, from MuJoCo Menagerie) at a pinned commit
# into backend/models/. The meshes are about 30 MB, so they are not kept in this repo.
set -euo pipefail
COMMIT=526cc497b73413ecd990200b926be9357c6e6b26
DEST="$(cd "$(dirname "$0")/.." && pwd)/models"
if [ -f "$DEST/universal_robots_ur5e/ur5e.xml" ]; then echo "Models already present."; exit 0; fi
TMP="$(mktemp -d)"
git clone --quiet --filter=blob:none --sparse https://github.com/google-deepmind/mujoco_menagerie "$TMP/m"
git -C "$TMP/m" sparse-checkout set universal_robots_ur5e
git -C "$TMP/m" checkout --quiet "$COMMIT"
mkdir -p "$DEST"
cp -r "$TMP/m/universal_robots_ur5e" "$DEST/"
rm -rf "$TMP"
echo "Fetched UR5e into $DEST"
