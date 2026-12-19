# PROTOTYPE: trial Home Repo (#423). Delete this folder after the trial.

Question: does the layout from the #420 and #421 decisions work in real sessions?
`config/` is a separate user scope (`CLAUDE_CONFIG_DIR`). The real `~/.claude` does not change.
All secrets here are fake. The SolidStart-Demo clone cannot push.

1. Log in one time:  scripts/start.sh home-repo   then `/login`, then `/exit`
2. Run the probes:   scripts/probe.sh | tee out/probe.txt
3. Real task, one project:   scripts/start.sh SolidStart-Demo
4. Real task, two projects:  scripts/start.sh home-repo --add-dir ../SolidStart-Demo --add-dir <second project>
   (a Home Repo session only reads projects; it writes its plan in the Home Repo)

No session needed: scripts/git-hooks.sh
Start again: delete work/ and config/, then run scripts/setup.sh <path to SolidStart-Demo>
