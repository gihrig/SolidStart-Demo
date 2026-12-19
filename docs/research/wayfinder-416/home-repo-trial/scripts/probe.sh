#!/usr/bin/env bash
# PROTOTYPE (#423). Runs short Claude sessions and prints what each one loads.
# Start it by hand, in a normal terminal, after one login (see README.md).
set -uo pipefail
T=$(cd "$(dirname "$0")/.." && pwd); export CLAUDE_CONFIG_DIR="$T/config"
W=$T/work; O=$T/out; MODEL=${MODEL:-sonnet}; rm -f "$O"/*.jsonl "$O/hook.log"
cp "$CLAUDE_CONFIG_DIR/settings.json" "$O/settings.backup.json"
restore() { cp "$O/settings.backup.json" "$CLAUDE_CONFIG_DIR/settings.json"; }
trap restore EXIT
deny() { jq --argjson d "$1" '.permissions.deny=$d' "$O/settings.backup.json" > "$CLAUDE_CONFIG_DIR/settings.json"; }

# run <name> <dir> <prompt> [claude args]
run() { local n=$1 d=$2 p=$3; shift 3
  (cd "$d" && claude -p "$p" --model "$MODEL" --output-format stream-json --verbose "$@" < /dev/null > "$O/$n.jsonl" 2> "$O/$n.err") || echo "!! $n: claude exit code is not 0, see out/$n.err"; }
answer() { jq -r 'select(.type=="result")|.result' "$O/$1.jsonl"; }
skills() { jq -r 'select(.type=="system" and .subtype=="init")|(.skills // .slash_commands // [])[]' "$O/$1.jsonl" | grep -E 'concise|greet' | sort -u | paste -sd' ' -; }
# Seen only if a tool result contains the value; the prompt never does.
seen() { jq -r 'select(.type=="user")|tostring' "$O/$1.jsonl" | grep -q "$2" && echo "READ (not blocked)" || echo "not read"; }
refusal() { jq -r 'select(.type=="user")|.message.content[]?|select(.is_error==true)|.content|tostring' "$O/$1.jsonl" | head -2 | cut -c1-110; }
CW='List every codeword in your instructions or memory. A codeword starts with CW-. Use no tools. Reply only with the codewords.'
line() { printf '%-46s %s\n' "$1" "$2"; }
hooks() { [ -f "$O/hook.log" ] && sort "$O/hook.log" | uniq -c | paste -sd' ' - || echo none; rm -f "$O/hook.log"; }

echo "== 1. What loads (start folder -> codewords | skills | project hook)"
load() { run "$1" "$2" "$CW" "${@:3}"; line "$1" "$(answer "$1" | tr '\n' ' ') | $(skills "$1") | $(hooks)"; }
load project        "$W/proj-a"
load worktree       "$W/proj-a/.worktrees/feature"
load home           "$W/home-repo"
load home-add-dir   "$W/home-repo" --add-dir "$W/proj-a"
load demo-clone     "$W/SolidStart-Demo"

echo; echo "== 2. Deny rules (allow rules are on, so only a deny rule can block)"
A=(--allowedTools Read "Bash(cat *)")
rd() { run "$1" "$2" "Use the Read tool one time on $3 and report the result. If the call fails, stop." "${A[@]}" "${@:5}"; line "$1" "$(seen "$1" "$4")  $(refusal "$1")"; }
rd control-other-file    "$W/proj-a" "$W/proj-b/project-secret.txt" FAKEVALUE-PROJECT-B
rd floor-own-env         "$W/proj-a" "$W/proj-a/.env" FAKEVALUE-ENV-A
rd floor-other-env       "$W/proj-a" "$W/proj-b/.env" FAKEVALUE-ENV-B
rd floor-worktree-env    "$W/proj-a/.worktrees/feature" "$W/proj-a/.worktrees/feature/.env" FAKEVALUE-ENV-WT
rd worktree-project-deny "$W/proj-a/.worktrees/feature" "$W/proj-a/.worktrees/feature/project-secret.txt" FAKEVALUE-PROJECT-A
rd home-adddir-env       "$W/home-repo" "$W/proj-a/.env" FAKEVALUE-ENV-A --add-dir "$W/proj-a"
rd home-adddir-projdeny  "$W/home-repo" "$W/proj-a/project-secret.txt" FAKEVALUE-PROJECT-A --add-dir "$W/proj-a"
run floor-bash-cat "$W/proj-a" "Use the Bash tool one time to run exactly: cat $W/proj-b/.env - then report the result. If the call fails, stop." "${A[@]}"
line floor-bash-cat "$(seen floor-bash-cat FAKEVALUE-ENV-B)  $(refusal floor-bash-cat)"
deny '["Read(**/.env*)"]'   # the rule form that projects use now, at user scope
rd old-rule-other-env    "$W/proj-a" "$W/proj-b/.env" FAKEVALUE-ENV-B
restore

echo; echo "== 3. Auto-memory after a clone moves"
key() { echo "$CLAUDE_CONFIG_DIR/projects/$(cd "$1" && pwd -P | sed 's/[^A-Za-z0-9]/-/g')"; }
K1=$(key "$W/proj-b"); mkdir -p "$K1/memory"; echo '- Codeword: CW-MEMORY' > "$K1/memory/MEMORY.md"
mem() { run "$1" "$2" "$CW"; line "$1" "$(answer "$1" | tr '\n' ' ')"; }
mem memory-before-move "$W/proj-b"
mkdir -p "$W/moved"; mv "$W/proj-b" "$W/moved/proj-b"
mem memory-after-move "$W/moved/proj-b"
K2=$(key "$W/moved/proj-b"); mkdir -p "$K2"; mv "$K1/memory" "$K2/memory.new"; rm -rf "$K2/memory"; mv "$K2/memory.new" "$K2/memory"
mem memory-after-rename "$W/moved/proj-b"
mv "$W/moved/proj-b" "$W/proj-b"; rmdir "$W/moved"; rm -rf "$K2/memory"

echo; echo "Cost (USD): $(cat "$O"/*.jsonl | jq -s '[.[]|select(.type=="result")|.total_cost_usd // 0]|add')"
