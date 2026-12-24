#!/usr/bin/env bash
# Prueba y compila el motor dentro de un contenedor, sin instalar Blood en tu máquina.
set -euo pipefail
cd "$(dirname "$0")/../engine"
docker build -q -t cuadra-motor -f Dockerfile . >/dev/null
docker run --rm --network none -v "$PWD:/engine" cuadra-motor bash -c '
  blood test && blood build cuadra.root --emit cdylib --target wasm32-unknown-unknown --lto thin --opt 3 -o cuadra.wasm'
ls -l cuadra.wasm
