// The history of the report numbers (#475, ADR-0035), in a local Turso file.
//
//   bun --no-install scripts/report-history.mjs <database> <input.json
//
// The input is {"rows": [...], "earlier": [...]}. It adds `rows`. It adds a row of
// `earlier` only if it is newer than the last value of its number: `earlier` fills
// the days without a run, and all days of a new number. Then it prints each value of each number, oldest first:
// {"<report>": {"<metric>": [["<run_at>", 1], ["<run_at>", 2]]}}.
//
// Only scripts/report-summary.mjs calls it, as its own process: a damaged file can
// crash the library, or make it hang (the call never returns). The page does not need this file. This is
// not the application database (ADR-0012).
// Test: scripts/report-summary.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// The package is a pinned dev dependency of the front-end.
const require = createRequire(join(import.meta.dirname, "../frontend/package.json"));
const { connect } = await import(pathToFileURL(require.resolve("@tursodatabase/database")).href);

const { rows, earlier } = JSON.parse(readFileSync(0, "utf8"));
const db = await connect(process.argv[2]);
await db.exec(`CREATE TABLE IF NOT EXISTS results (
	id INTEGER PRIMARY KEY,
	run_at TEXT NOT NULL,
	commit_sha TEXT NOT NULL,
	report TEXT NOT NULL,
	result TEXT NOT NULL,
	metric TEXT,
	value REAL
)`);
const insert = await db.prepare(
	"INSERT INTO results (run_at, commit_sha, report, result, metric, value) VALUES (?, ?, ?, ?, ?, ?)",
);
const newest = await db.prepare("SELECT report, metric, max(run_at) AS last FROM results WHERE metric IS NOT NULL GROUP BY report, metric");
const last = Object.fromEntries((await newest.all()).map((row) => [`${row.report} ${row.metric}`, row.last]));
await db.transaction(async () => {
	for (const row of [...earlier.filter(({ report, metric, run_at }) => run_at > (last[`${report} ${metric}`] ?? "")), ...rows])
		await insert.run(row.run_at, row.commit_sha, row.report, row.result, row.metric, row.value);
})();

const history = {};
const select = await db.prepare("SELECT run_at, report, metric, value FROM results WHERE metric IS NOT NULL ORDER BY id");
for (const { run_at, report, metric, value } of await select.all()) {
	((history[report] ??= {})[metric] ??= []).push([run_at, value]);
}
await db.close();
console.log(JSON.stringify(history));
