// Test for the job times of GitHub Actions. Proves that scripts/report-actions.mjs:
//   1. Reads each completed job one time, also in an active run. A skipped job does not count.
//   2. Reads a run again only if it changed or is active, and keeps a run that GitHub does not list.
//   3. Fails if `gh` fails, so the last good log stays.
//
// `gh` is a stub that applies the real `jq` filters. Needs bun and jq.
//   node scripts/report-actions.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const TMP = mkdtempSync(join(tmpdir(), "report-actions-"));
after(() => rmSync(TMP, { recursive: true }));
const LAST = join(TMP, "git.txt");
const CALLS = join(TMP, "calls");

// gh api --paginate <path> --jq <filter>
writeFileSync(
	join(TMP, "gh"),
	`#!/bin/sh
echo "$3" >>"${CALLS}"
case "$3" in
*/jobs*) id="\${3#*/runs/}"; file="jobs-\${id%%/*}.json" ;;
*) file=runs.json ;;
esac
jq -r "$5" "${TMP}/$file"
`,
);
chmodSync(join(TMP, "gh"), 0o755);

const json = (name, value) => writeFileSync(join(TMP, name), JSON.stringify(value));
const run = (id, updated_at, status = "completed") => ({ id, updated_at, status });
const job = (name, started_at, completed_at, conclusion = "success") => ({ name, started_at, completed_at, conclusion });
const at = (time) => `2026-12-02T${time}Z`;

function start() {
	rmSync(CALLS, { force: true });
	const result = spawnSync("bun", [join(import.meta.dirname, "report-actions.mjs"), LAST], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${TMP}:${process.env.PATH}` },
	});
	const calls = existsSync(CALLS) ? readFileSync(CALLS, "utf8").trim().split("\n") : [];
	return { ...result, lines: result.stdout.trim().split("\n"), calls };
}

test("reads new and changed runs only, and each job one time", () => {
	json("runs.json", { workflow_runs: [run(1, at("10:09:00"))] });
	const first = job("Front  end", at("10:00:00"), at("10:01:30"));
	const skipped = job("e2e", at("10:00:08"), at("10:00:00"), "skipped");
	json("jobs-1.json", { jobs: [first, skipped] });
	const initial = start();
	assert.equal(initial.status, 0, initial.stderr);
	assert.deepEqual(initial.lines, [`run 1 ${at("10:09:00")}`, `job ${at("10:01:30")} 90 Front end`]);
	assert.ok(!initial.calls[0].includes("created="));

	// The last good file also has the git log.
	writeFileSync(LAST, `commit abc x\n1\t2\ta.ts\n${initial.stdout}`);
	const same = start();
	assert.deepEqual(same.lines, initial.lines);
	assert.equal(same.calls.length, 1);
	assert.match(same.calls[0], /created=%3E%3D2026-11-01$/);

	// A second attempt lists the first job again. Run 9 is not in the list of GitHub.
	writeFileSync(LAST, `${initial.stdout}run 9 x\njob ${at("09:00:00")} 60 Old\n`);
	json("runs.json", { workflow_runs: [run(1, at("12:00:00"))] });
	json("jobs-1.json", { jobs: [first, first, job("e2e", at("11:00:00"), at("11:00:10"))] });
	assert.deepEqual(start().lines, [
		`run 1 ${at("12:00:00")}`,
		`job ${at("10:01:30")} 90 Front end`,
		`job ${at("11:00:10")} 10 e2e`,
		"run 9 x",
		`job ${at("09:00:00")} 60 Old`,
	]);
});

test("reads the completed jobs of an active run, and reads that run again", () => {
	rmSync(LAST, { force: true });
	json("runs.json", { workflow_runs: [run(3, at("10:02:00"), "in_progress")] });
	const done = job("Security", at("10:00:00"), at("10:01:00"));
	json("jobs-3.json", { jobs: [done, job("e2e", at("10:00:00"), null, null)] });
	const active = start();
	assert.deepEqual(active.lines, ["run 3 active", `job ${at("10:01:00")} 60 Security`]);
	writeFileSync(LAST, active.stdout);
	json("jobs-3.json", { jobs: [done, job("e2e", at("10:00:00"), at("10:03:00"))] });
	assert.equal(start().lines.length, 3);
	json("runs.json", { workflow_runs: [run(3, at("10:03:00"))] });
	assert.deepEqual(start().lines, [`run 3 ${at("10:03:00")}`, `job ${at("10:01:00")} 60 Security`, `job ${at("10:03:00")} 180 e2e`]);
});

test("fails if gh fails", () => {
	rmSync(join(TMP, "runs.json"));
	assert.notEqual(start().status, 0);
});
