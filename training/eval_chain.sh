#!/bin/bash
# Post-training chain: merge adapter -> GGUF -> dev short battery.
# Usage: bash eval_chain.sh <adapter_dir> <tag>
set -e
cd ~/workspace/distortion-daily/training
ADAPTER=$1
TAG=$2
./venv/bin/python -u -m daddy.merge --adapter "$ADAPTER" --out "models/daddy-${TAG}-merged"
./venv/bin/python -u tools/llama.cpp/convert_hf_to_gguf.py "models/daddy-${TAG}-merged" \
    --outtype f16 --outfile "models/daddy-${TAG}-f16.gguf"
tools/llama.cpp/build/bin/llama-quantize "models/daddy-${TAG}-f16.gguf" \
    "models/daddy-${TAG}-q4_k_m.gguf" Q4_K_M
./venv/bin/python -u -m daddy.runner --prompt prompt_final.txt \
    --run-name "tuned-${TAG}-short" --gguf "models/daddy-${TAG}-q4_k_m.gguf" --short
echo "CHAIN DONE: $TAG"
