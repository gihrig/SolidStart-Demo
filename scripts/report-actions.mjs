// The job times of GitHub Actions, for the "GitHub Actions minutes" card. Prints one line for
// each run, then one line for each of its completed jobs:
//
//   run <id> <updated_at, or "active" if the run is not complete>
//   job <completed_at> <seconds> <name>
//
//   bun scripts/report-actions.mjs <last good output>
//
// GitHub has no total for a public repo, so each run needs one request. A run that is
// in the last good output (reports/scheduled/git.txt) is not read again, unless it
// changed or was active. The first start reads all runs, which takes some minutes. Needs `gh` with a login.
//
// scripts/scheduled-run.sh calls it. Test: scripts/report-actions.test.mjs
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const DAY = 86_400_000;
// GitHub allows a new attempt of a run for 30 days.
const CAN_CHANGE = 31 * DAY;
// GitHub limits the requests per minute.
const PARALLEL = 5;

const exec = promisify(execFile);
/** Prints the result of a `jq` filter, as lines. `{owner}/{repo}` is the repo of this folder. */
async function api(path, jq) {
	const { stdout } = await exec("gh", ["api", "--paginate", `repos/{owner}/{repo}/actions/${path}`, "--jq", jq], {
		cwd: join(import.meta.dirname, ".."),
		maxBuffer: Infinity,
	});
	return stdout.split("\n").filter(Boolean);
}

/** The runs of the last good output: the id, and its lines. */
const known = new Map();
let newest = 0;
const last = process.argv[2];
let lines;
for (const line of last && existsSync(last) ? readFileSync(last, "utf8").split("\n") : []) {
	const run = /^run (\d+) \S+$/.exec(line);
	if (run) known.set(run[1], (lines = [line]));
	else if (line.startsWith("job ")) {
		lines?.push(line);
		newest = Math.max(newest, Date.parse(line.split(" ")[1]) || 0);
	}
}

const since = newest ? `&created=%3E%3D${new Date(newest - CAN_CHANGE).toISOString().slice(0, 10)}` : "";
const runs = await api(
	`runs?per_page=100${since}`,
	'.workflow_runs[] | "run \\(.id) \\(if .status == "completed" then .updated_at else "active" end)"',
);
const changed = runs.filter((run) => run.endsWith(" active") || known.get(run.split(" ")[1])?.[0] !== run);

async function readJobs() {
	for (let run = changed.pop(); run; run = changed.pop()) {
		const id = run.split(" ")[1];
		// All attempts. A skipped job used no time. A new attempt lists the jobs that it did
		// not run again with their first times, so `Set` removes them.
		const jobs = await api(
			`runs/${id}/jobs?filter=all&per_page=100`,
			'.jobs[] | select(.conclusion != "skipped" and .started_at and .completed_at) | "job \\(.completed_at) \\([(.completed_at | fromdate) - (.started_at | fromdate), 0] | max) \\(.name | gsub("\\\\s+"; " "))"',
		);
		known.set(id, [run, ...new Set(jobs)]);
	}
}
await Promise.all(Array.from({ length: PARALLEL }, readJobs));
for (const run of known.values()) console.log(run.join("\n"));
