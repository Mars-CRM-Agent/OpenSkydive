#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
if [[ ! -e config.json ]]; then cp config.example.json config.json; fi
zsh ../native/build.sh --adhoc
swiftc -O -swift-version 5 chrome-input.swift -o chrome-input
bash bar-ui/build.sh
