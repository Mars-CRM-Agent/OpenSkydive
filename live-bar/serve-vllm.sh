#!/bin/bash
# Run on a private GPU host. Forward port 8000 over SSH if the Mac is elsewhere.
set -euo pipefail
exec vllm serve Qwen/Qwen3-VL-8B-Instruct \
  --host 127.0.0.1 --port 8000 --max-model-len 32768 \
  --enable-auto-tool-choice --tool-call-parser hermes
