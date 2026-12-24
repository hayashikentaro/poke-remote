#!/bin/bash
cd "$(dirname "$0")"
mkdir -p -m 700 private
export PATH="$HOME/.local/bin:$HOME/.volta/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export LANG=en_US.UTF-8
exec env/bin/python -u server.py >>private/server.log 2>&1
