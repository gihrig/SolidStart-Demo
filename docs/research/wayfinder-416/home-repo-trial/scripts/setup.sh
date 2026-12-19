#!/usr/bin/env bash
# PROTOTYPE (#423) - throwaway. Builds config/ and work/ from nothing.
# Usage: scripts/setup.sh <path to SolidStart-Demo>
set -euo pipefail
T=$(cd "$(dirname "$0")/.." && pwd); DEMO=${1:?path to SolidStart-Demo}
[ -e "$T/work" ] && { echo "work/ exists. Delete $T/work first."; exit 1; }
mkdir -p "$T/config" "$T/work" "$T/out"; cd "$T/work"
g() { git -c user.name=trial -c user.email=trial@example.invalid -c core.hooksPath=/dev/null "$@"; }

# --- Home Repo: shared rules, one plugin with one skill, pointers
mkdir -p home-repo/{shared,.claude-plugin,plugins/home/.claude-plugin,plugins/home/skills}
cp -R "$DEMO/.claude/skills/concise" home-repo/plugins/home/skills/concise
cat > home-repo/CLAUDE.md <<X
# Home Repo (trial)
Codeword: CW-HOMEREPO
Projects are read-only here. Edit a project only in a session that starts in it.
See \`pointers.md\` for the path of each project.
X
cat > home-repo/shared/rules.md <<X
# Shared rules (trial)
Codeword: CW-SHARED
- Use US English.
- Call previously existing code "existing", not "hand written".
X
cat > home-repo/pointers.md <<X
| Project | Path | Remote |
| - | - | - |
| SolidStart-Demo | ../SolidStart-Demo | gihrig/SolidStart-Demo |
| proj-a | ../proj-a | none (fixture) |
| proj-b | ../proj-b | none (fixture) |
X
echo '{"name":"home-repo","owner":{"name":"trial"},"plugins":[{"name":"home","source":"./plugins/home","description":"Shared work habits (trial)"}]}' > home-repo/.claude-plugin/marketplace.json
echo '{"name":"home","version":"0.0.1","description":"Shared work habits (trial)"}' > home-repo/plugins/home/.claude-plugin/plugin.json
g -C home-repo init -q -b main; g -C home-repo add -A; g -C home-repo commit -qm init

# --- Two fixture projects. proj-a has its own rule, hook, deny rule and skill.
for p in a b; do
  mkdir -p proj-$p/.claude/skills/greet-$p
  P=$(echo $p | tr a-z A-Z)
  printf '# proj-%s\nCodeword: CW-PROJ%s\n' $p $P > proj-$p/CLAUDE.md
  printf -- '---\nname: greet-%s\ndescription: Say hello from proj-%s.\n---\nSay hello.\n' $p $p > proj-$p/.claude/skills/greet-$p/SKILL.md
  printf '.env\n.worktrees/\n' > proj-$p/.gitignore
  echo "FAKE=FAKEVALUE-ENV-$P" > proj-$p/.env
  echo "FAKEVALUE-PROJECT-$P" > proj-$p/project-secret.txt
  cat > proj-$p/.claude/settings.json <<X
{ "permissions": { "deny": ["Read(**/project-secret.txt)"] },
  "hooks": { "SessionStart": [ { "hooks": [ { "type": "command", "command": "echo proj-$p >> '$T/out/hook.log'" } ] } ] } }
X
  g -C proj-$p init -q -b main; g -C proj-$p add -A; g -C proj-$p commit -qm init
done
g -C proj-a worktree add -q .worktrees/feature -b feature
echo "FAKE=FAKEVALUE-ENV-WT" > proj-a/.worktrees/feature/.env

# --- Clone of SolidStart-Demo for the real tasks. It cannot push.
git clone -q "$DEMO" SolidStart-Demo
git -C SolidStart-Demo remote set-url origin https://github.com/gihrig/SolidStart-Demo.git
git -C SolidStart-Demo remote set-url --push origin no-push-from-trial
git -C SolidStart-Demo switch -q -c trial-423
rm -r SolidStart-Demo/.claude/skills/concise   # decision #421: it moves to the Home Repo

# --- User scope (throwaway copy; the real ~/.claude does not change)
echo "@~/${T#"$HOME"/}/work/home-repo/shared/rules.md" > "$T/config/CLAUDE.md"
echo '{ "permissions": { "deny": ["Read(//**/.env*)", "Read(//**/.ssh/**)", "Bash(sudo *)"] } }' > "$T/config/settings.json"
export CLAUDE_CONFIG_DIR="$T/config"
claude plugin marketplace add "$T/work/home-repo"
claude plugin install home@home-repo --scope user
