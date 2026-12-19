#!/usr/bin/env bash
# PROTOTYPE (#423). Start Claude with the trial user scope, in a folder of work/.
# Usage: scripts/start.sh <folder in work/> [claude args]
T=$(cd "$(dirname "$0")/.." && pwd); export CLAUDE_CONFIG_DIR="$T/config"
cd "$T/work/$1" && shift && exec claude "$@"
