// The history of the report numbers (#475, ADR-0035), in a local Turso file.
//
//   bun --no-install scripts/report-history.mjs <database> <rows.json
//
// It adds the rows from stdin and keeps the earlier ones. Then it prints the last
// 30 values of each number, oldest first, and the time of the last one:
// {"<report>": {"<metric>": {"values": [1, 2], "last": "<run_at>"}}}.
//
// Only scripts/report-summary.mjs calls it, as its own process: a damaged file can
// crash the library, or make it hang (the call never returns). The page does not need this file. This is
// not the application database (ADR-0012).
// Test: scripts/report-summary.test.mjs
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const LIMIT = 30;

// The package is a pinned dev dependency of the front-end.
const require = createRequire(join(import.meta.dirname, "../frontend/package.json"));
const { connect } = await import(pathToFileURL(require.resolve("@tursodatabase/database")).href);

const rows = JSON.parse(readFileSync(0, "utf8"));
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
await db.transaction(async () => {
	for (const row of rows)
		await insert.run(row.run_at, row.commit_sha, row.report, row.result, row.metric, row.value);
})();

const history = {};
const select = await db.prepare("SELECT run_at, report, metric, value FROM results WHERE metric IS NOT NULL ORDER BY id");
for (const { run_at, report, metric, value } of await select.all()) {
	const entry = ((history[report] ??= {})[metric] ??= { values: [] });
	entry.values.push(value);
	if (entry.values.length > LIMIT) entry.values.shift();
	entry.last = run_at;
}
await db.close();
console.log(JSON.stringify(history));
