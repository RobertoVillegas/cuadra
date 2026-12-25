#!/usr/bin/env bash
# Tests and compiles the engine inside a container, without installing Blood on your machine.
set -euo pipefail
cd "$(dirname "$0")/../engine"
docker build -q -t cuadra-engine -f Dockerfile . >/dev/null
docker run --rm --network none -v "$PWD:/engine" cuadra-engine bash -c '
  blood test && blood build cuadra.root --emit cdylib --target wasm32-unknown-unknown --lto thin --opt 3 -o cuadra.wasm'
ls -l cuadra.wasm
