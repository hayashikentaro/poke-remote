#!/bin/bash
# Prepare this Mac to run the host. Safe to run again after moving the folder.
set -eu
cd "$(dirname "$0")"
command -v tmux >/dev/null || { echo "tmuxが見つかりません。brew install tmux を実行してください。"; exit 1; }
if [ ! -x env/bin/python ]; then
  python=
  for name in python3.14 python3.13 python3.12 python3.11 python3; do
    if "$name" -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null; then python=$name; break; fi
  done
  [ -n "$python" ] || { echo "Python 3.11以降が見つかりません。brew install python を実行してください。"; exit 1; }
  "$python" -m venv --clear env
fi
env/bin/python -m pip install -q --disable-pip-version-check -r requirements.txt
# Poke Client reads this file to find the host.
app="$HOME/Library/Application Support/com.poke.hostclient"
mkdir -p "$app"
pwd -P > "$app/host-directory"
echo "準備できました: $PWD"
