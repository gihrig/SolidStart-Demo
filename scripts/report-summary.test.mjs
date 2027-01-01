// Test for the report summary (#475, ADR-0035). Proves the properties that
// `reports/index.html` depends on:
//   1. The summary holds the main numbers, the commit and the time of each report.
//   2. A failed gate or update shows its own numbers. Another failed step keeps the
//      last good ones. A missing or old report is marked.
//   3. A damaged report or results file does not hide the other reports.
//   4. Each run adds rows to the database, and keeps the earlier ones. Without the
//      database, or with a damaged one, the page still shows the current results.
//   5. The Git activity graph has a value for each day since the first commit. The Actions
//      minutes are the billable ones of each month.
//   6. A report without an HTML page has a summary page.
//   7. The page opens from file:// in Chromium, Firefox and WebKit. It shows new
//      data after a reload, makes no network request, shows HTML in a report as
//      text, each link opens, and the trend opens a graph with four periods.
//
// The script runs in a temporary folder. Needs bun, sqlite3, `bun install` in frontend/
// and the Playwright browsers. Local only, like the page.
//   node scripts/report-summary.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { pathToFileURL } from "node:url";

const SCRIPTS = import.meta.dirname;
const require = createRequire(join(SCRIPTS, "../frontend/package.json"));
const playwright = require("@playwright/test");

const TMP = mkdtempSync(join(tmpdir(), "report-summary-"));
const REPORTS = join(TMP, "reports");
after(() => rmSync(TMP, { recursive: true }));

const A = "a".repeat(40);
const B = "b".repeat(40);

const write = (path, text) => {
	const file = join(REPORTS, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, text);
};
let summary;
/** Records one step, as scheduled-run.sh does, and returns the cards by id. */
const record = (step, result, commit = A, seconds = 12) => {
	execFileSync("bun", [join(TMP, "scripts/report-summary.mjs"), step, result, commit, String(seconds)]);
	const window = {};
	new Function("window", readFileSync(join(REPORTS, "summary.js"), "utf8"))(window);
	summary = window.reportSummary;
	return Object.fromEntries(window.reportSummary.reports.map((card) => [card.id, card]));
};
const DB = join(REPORTS, "reports.db");
/** Reads the database with another tool. */
const sql = (query) => execFileSync("sqlite3", [DB, query], { encoding: "utf8" }).trim().split("\n");
const numbers = (card) => Object.fromEntries(card.metrics.map((m) => [m.name, m.value]));

const values = (metric) => metric.history?.map(([, value]) => value);
const links = (card) => card.links.map(({ name, href }) => `${name}: ${href}`);
const DAY = 86_400_000;
const daysAgo = (days) => new Date(Date.now() - days * DAY).toISOString();

const gate = (ok, failed = 0) =>
	"gate: some-check          3 s  ok\n".repeat(ok) +
	"gate: bad-check           3 s  FAILED (exit 1)\n".repeat(failed);

beforeEach(() => {
	rmSync(TMP, { recursive: true });
	mkdirSync(TMP);
	for (const name of ["report-summary.mjs", "report-summary.html", "report-history.mjs", "report-git.mjs", "report-pages.mjs"])
		cpSync(join(SCRIPTS, name), join(TMP, "scripts", name));
	mkdirSync(join(TMP, "frontend"));
	writeFileSync(join(TMP, "frontend/package.json"), "{}");
	symlinkSync(join(SCRIPTS, "../frontend/node_modules"), join(TMP, "frontend/node_modules"));

	write("scheduled/gate.txt", gate(35));
	write("playwright-report/index.html", "<h1>e2e</h1>");
	write("coverage/index.html", "<h1>front-end coverage</h1>");
	write(
		"coverage/clover.xml",
		`<coverage><project><metrics statements="200" coveredstatements="197" conditionals="50" coveredconditionals="40" methods="10" coveredmethods="9"/><metrics statements="1" coveredstatements="0"/></project></coverage>`,
	);
	write("coverage-backend/index.html", "<h1>back-end coverage</h1>");
	write(
		"coverage-backend/summary.json",
		`{"data":[{"totals":{"lines":{"percent":81.25},"functions":{"percent":70},"regions":{"percent":66.666}}}]}`,
	);
	write(
		"lighthouse/lighthouse-report.html",
		`<h1>lighthouse</h1><script>window.__LIGHTHOUSE_JSON__ = {"note":"}; \\u003c/script>","categories":{"performance":{"score":0.98},"accessibility":{"score":1},"best-practices":{"score":0.96},"seo":{"score":0.9}}};</script>`,
	);
	write("mutation/stryker/index.html", "<h1>stryker</h1>");
	write(
		"mutation/summary.md",
		"## Stryker mutation score (front-end, `src`)\n\n**Score: 83.5%** — report-only\n\n| Survived | 391 |\n\n" +
			"## cargo-mutants mutation score (back-end)\n\n**Score: 72.7%** — report-only\n\n| missed | 108 |\n",
	);
	// `caught` and `missed` are in two shards.
	const mutant = (summary, file, change) => ({ summary, scenario: { Mutant: { file, name: `${file}:${change}` } } });
	const shards = [
		[{ summary: "Success", scenario: "Baseline" }, mutant("CaughtMutant", "src/a.rs", "1:1: replace x"), mutant("Unviable", "src/a.rs", "2:1: replace y")],
		[mutant("MissedMutant", "src/a.rs", "3:1: replace Vec<i64> with vec![]"), mutant("Timeout", "src/b.rs", "4:1: replace z"), mutant("CaughtMutant", "src/a.rs", "5:1: delete !")],
	];
	shards.forEach((outcomes, index) =>
		write(`mutation/cargo-mutants/shard-${index}/mutants.out/outcomes.json`, JSON.stringify({ outcomes })),
	);
	write(
		"scheduled/git.txt",
		[
			`commit ${"3".repeat(40)} ${daysAgo(1)} [${A} ${B}] Merge pull request #7 from x/y`,
			"",
			`commit ${"2".repeat(40)} ${daysAgo(2)} [${A}] feat: b`,
			"",
			"10\t4\tfrontend/src/a.ts",
			"900\t800\tfrontend/bun.lock",
			"33\t0\tscripts/fixtures/sbom/yarn.lock",
			"70\t60\tREADME.md",
			"-\t-\tlogo.png",
			`commit ${"1".repeat(40)} ${daysAgo(20)} [] feat: commit a`,
			"",
			"100\t0\tbackend/src/main.rs",
			"run 2 x",
			`job ${daysAgo(1)} 100 Security`,
			`job ${daysAgo(2)} 110 Front-end`,
			"run 1 x",
			`job ${daysAgo(10)} 600 Security`,
			"",
		].join("\n"),
	);
	write(
		"scheduled/geiger.txt",
		"0/0        17/17        1/1    0/0     0/0      !  tracing 0.1.45\n331/1278 26305/53933 734/1090 85/92 1039/1822 !  │   ├── libc 0.2.1\n" +
			"0/0        17/17        1/1    0/0     0/0      !  │   └── tracing 0.1.45\n0/0 0/0 0/0 0/0 0/0 ?  └── clean 1.0.0\n\n331/1278   26322/53950  735/1091 85/92   1039/1822\n",
	);
	write(
		"scheduled/fallow-fe.txt",
		"noise of bun install\n## Fallow codebase report\n\n> [!WARNING]\n> **4 issues** found\n\n| File | Export |\n|---|---|\n| `src/<b>.ts` | `unused` |\n\n## Fallow health report\n\n> **No functions exceed complexity thresholds**\n\n**9** files\n\n" +
			"## Fallow duplication report\n\nFound **1 clone groups** (2 instances) in 2 files.\n",
	);
	write(
		"scheduled/fallow-be.txt",
		"## cargo-fallow: unused dependencies\n\ncargo fallow check: 7 members, 8 targets\n1 issue\n\n== deps ==\n  web/Cargo.toml\n    :20 serde_json [dependencies], used only by unit-test\n\n## cargo-fallow: complexity\n" +
			"  src/a.rs:99 handle_socket cyclomatic 17 cognitive 29 (high, 100 lines)\n  src/b.rs:9 other cyclomatic 30 cognitive 2 (high, 10 lines)\n",
	);
	write("scheduled/update.txt", "update: main is aaaaaaa. Checkout: /x\nupdate: no new versions.\n");
});

const STEPS = [
	"git",
	"gate",
	"cover-fe",
	"cover-be",
	"lighthouse",
	"mutation",
	"geiger",
	"fallow-fe",
	"fallow-be",
	"update",
];
const recordAll = (commit = A) => STEPS.map((step) => record(step, "ok", commit)).at(-1);

test("each report has its result, numbers, commit, time and link", () => {
	const cards = recordAll();
	for (const card of Object.values(cards)) {
		assert.equal(card.status, "passed", card.id);
		assert.equal(card.commit, A, card.id);
		assert.equal(card.seconds, 12, card.id);
		assert.ok(Math.abs(Date.now() - Date.parse(card.finished)) < 60_000, card.id);
		assert.ok(card.links.length > 0, card.id);
	}
	assert.deepEqual(numbers(cards.gate), { "checks passed": 35, "checks failed": 0, "checks in the gate": 35 });
	assert.deepEqual(numbers(cards["cover-fe"]), { lines: 98.5, branches: 80, functions: 90 });
	assert.deepEqual(numbers(cards["cover-be"]), { lines: 81.3, functions: 70, regions: 66.7 });
	assert.deepEqual(numbers(cards.lighthouse), {
		performance: 98,
		accessibility: 100,
		"best practices": 96,
		SEO: 90,
	});
	assert.deepEqual(numbers(cards.stryker), { score: 83.5, survived: 391 });
	assert.deepEqual(numbers(cards["cargo-mutants"]), { score: 72.7, missed: 108 });
	assert.deepEqual(numbers(cards.geiger), {
		"unsafe expressions used": 26322,
		"unsafe functions used": 331,
	});
	assert.deepEqual(numbers(cards["fallow-fe"]), {
		"dead-code issues": 4,
		"complex functions": 0,
		"clone groups": 1,
	});
	assert.deepEqual(numbers(cards["fallow-be"]), { "dependency issues": 1, "complex functions": 2 });
	assert.equal(cards.update.text, "no new versions.");
	assert.deepEqual(numbers(cards.update), { "packages updated": 0 });
	// Not the lock file, the document or the commit of 20 days ago.
	assert.deepEqual(numbers(cards.git), { "lines added": 10, "lines deleted": 4, commits: 1, "PRs merged": 1 });
	assert.deepEqual(Object.keys(cards).slice(0, 3), ["gate", "update", "git"]);
	assert.equal(Object.keys(cards).at(-1), "geiger");
	assert.deepEqual(links(cards.gate), ["End-to-end tests: playwright-report/index.html", "Gate log: scheduled/gate.txt"]);
	assert.deepEqual(links(cards.stryker), ["Summary: mutation/stryker/index.html", "Full report: mutation/summary.md"]);
	assert.deepEqual(links(cards["cargo-mutants"]), ["Summary: summaries/cargo-mutants.html", "Full report: mutation/summary.md"]);
	for (const id of ["geiger", "fallow-fe", "fallow-be"])
		assert.deepEqual(links(cards[id]), [`Summary: summaries/${id}.html`, `Full report: scheduled/${id}.txt`]);
});

test("a clean back-end fallow report gives zeros", () => {
	write("scheduled/fallow-be.txt", "cargo fallow check: 1 member\nNo issues found\n\nNo function is over a limit\n");
	assert.deepEqual(numbers(record("fallow-be", "ok")["fallow-be"]), {
		"dependency issues": 0,
		"complex functions": 0,
	});
});

/** The cells of each table row in a summary page, as text. */
const rowsOf = (id) =>
	[...readFileSync(join(REPORTS, `summaries/${id}.html`), "utf8").matchAll(/<tr>(<td>.*?)<\/tr>/g)].map(([, row]) =>
		row.split("</td>").slice(0, -1).map((cell) => [...cell.matchAll(/>([^<]*)/g)].map(([, text]) => text).join("").trim()),
	);

test("a summary page has the numbers of each file or crate", () => {
	recordAll();
	assert.deepEqual(rowsOf("cargo-mutants"), [
		["All files", "75.0%", "2", "1", "1", "1", "5"],
		["src/a.rs", "66.7%", "2", "1", "0", "1", "4"],
		["src/b.rs", "100.0%", "0", "0", "1", "0", "1"],
	]);
	assert.match(readFileSync(join(REPORTS, "summaries/cargo-mutants.html"), "utf8"), /3:1: replace Vec&lt;i64&gt; with/);
	// A crate that is two times in the tree has one row. The clean crate has none.
	assert.deepEqual(rowsOf("geiger"), [
		["All crates", "331", "26,322", "735", "85", "1,039"],
		["libc 0.2.1", "331", "26,305", "734", "85", "1,039"],
		["tracing 0.1.45", "0", "17", "1", "0", "0"],
	]);
	assert.deepEqual(rowsOf("fallow-fe"), [["src/&lt;b&gt;.ts", "unused"]]);
	assert.doesNotMatch(readFileSync(join(REPORTS, "summaries/fallow-fe.html"), "utf8"), /noise|WARNING/);
	assert.deepEqual(rowsOf("fallow-be"), [
		["web/Cargo.toml:20", "serde_json", "[dependencies], used only by unit-test"],
		["src/a.rs:99", "handle_socket", "17", "29", "high", "100"],
		["src/b.rs:9", "other", "30", "2", "high", "10"],
	]);
});

test("a summary page that cannot be made does not hide the numbers", () => {
	write("mutation/cargo-mutants/shard-0/mutants.out/outcomes.json", "{");
	const card = record("mutation", "ok")["cargo-mutants"];
	assert.equal(card.status, "passed");
	assert.deepEqual(links(card), ["Full report: mutation/summary.md"]);
});

test("the Git activity graph has the sum of each day, and the card has the sum of 7 days", () => {
	const { git } = record("git", "ok");
	const metric = (name) => git.metrics.find((m) => m.name === name);
	const byDay = (name) => new Map(metric(name).history.map(([at, value]) => [new Date(at).toLocaleDateString(), value]));
	const day = (days) => new Date(daysAgo(days)).toLocaleDateString();
	const added = byDay("lines added");
	// The day of the first commit, each day without a commit, and today. 20 times 24 hours
	// can be 19 or 21 calendar days if the clock changes, so count the dates.
	const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
	const size = Math.round((midnight(Date.now()) - midnight(daysAgo(20))) / DAY) + 1;
	assert.equal(added.size, size);
	assert.deepEqual([...added].filter(([, value]) => value > 0), [[day(20), 100], [day(2), 10]]);
	assert.deepEqual([...byDay("PRs merged")].filter(([, value]) => value > 0), [[day(1), 1]]);
	assert.equal(metric("lines added").value, 10);
	// The database has one row for the run. The days come from the log.
	assert.equal(sql("SELECT id FROM results WHERE report = 'git' AND metric = 'lines added'").length, 1);
	assert.equal(record("git", "ok").git.metrics[0].history.length, size);
});

test("the Actions minutes are for one month, as on a bill", () => {
	const git = (jobs) => write("scheduled/git.txt", `commit ${A} 2026-01-01T00:00:00Z [] a\nrun 1 x\n${jobs.map((job) => `job ${job}\n`).join("")}`);
	git([
		// A free job adds 0 minutes, but the history starts with it.
		"2026-01-28T12:00:00Z 600 Dependabot",
		// Each job rounds up: 1 + 2 minutes. Dependabot is free.
		"2026-01-30T10:00:00Z 5 Security",
		"2026-01-30T11:00:00Z 61 Front-end",
		"2026-01-30T12:00:00Z 600 Dependabot",
		"2026-01-31T12:00:00Z 240 Security",
		"2026-02-02T12:00:00Z 60 Security",
	]);
	const { actions } = record("git", "ok");
	const saved = (name) => Object.fromEntries(actions.metrics.find((m) => m.name === name).history.map(([at, value]) => [at.slice(0, 10), value]));
	const minutes = saved("minutes this month");
	assert.equal(Object.keys(minutes)[0], "2026-01-29");
	assert.equal(minutes["2026-01-29"], 0);
	assert.equal(minutes["2026-01-31"], 3);
	// The start of the first day has the full month before it. Then the count starts again.
	assert.equal(minutes["2026-02-01"], 7);
	assert.equal(minutes["2026-02-02"], 0);
	assert.equal(minutes["2026-02-03"], 1);
	const forecast = saved("month forecast");
	assert.equal(forecast["2026-02-01"], 7);
	// 1 minute, and 26 days at 8 minutes for 7 days.
	assert.equal(forecast["2026-02-03"], Math.round(1 + (26 * 8) / 7));
});

test("the Actions minutes get their earlier days, and a second run adds only itself", () => {
	record("git", "ok");
	const minutes = "FROM results WHERE metric = 'minutes this month' ORDER BY id";
	const first = sql(`SELECT value ${minutes}`);
	// 10 midnights since the first job, and this run.
	assert.equal(first.length, 11);
	assert.equal(first[0], "10.0");
	sql("DELETE FROM results WHERE metric = 'minutes this month'");
	const { actions } = record("git", "ok");
	assert.deepEqual(sql(`SELECT value ${minutes}`), first);
	assert.equal(actions.metrics[0].history.length, 11);
	// The other number did not lose its days, so it gets only the two runs.
	assert.equal(sql("SELECT id FROM results WHERE metric = 'month forecast'").length, 12);
	// After three days without a run, the next one adds their values.
	sql(`DELETE FROM results WHERE report = 'actions' AND run_at > '${daysAgo(3)}'`);
	record("git", "ok");
	assert.deepEqual(sql(`SELECT value ${minutes}`), first);
});

test("a git log without job times shows the other numbers", () => {
	write("scheduled/git.txt", `commit ${"1".repeat(40)} ${daysAgo(1)} [] a\n`);
	const { git, actions } = record("git", "ok");
	assert.equal(git.status, "passed");
	assert.equal(actions.status, "no number");
	assert.deepEqual(Object.keys(numbers(git)), ["lines added", "lines deleted", "commits", "PRs merged"]);
});

test("the update card counts the new versions", () => {
	write("scheduled/update.txt", "^ browserslist 1.4.0 -> 1.4.1\n^ iconv-lite 0.7.3 -> 0.7.4 (v1.1.0 available)\n    Updating crates.io index\n    Updating js-sys v0.3.107 -> v0.3.108\n    Updating rand v0.8.5 -> v0.8.6 (available: v0.9.0)\nbun-pin: bun 1.4.5 -> 1.5.0.\nupdate: main is a\n");
	assert.deepEqual(numbers(record("update", "ok").update), { "packages updated": 5 });
	write("scheduled/update.txt", "bun-pin: no newer bun than 1.5.0.\nupdate: no new versions.\n");
	assert.deepEqual(numbers(record("update", "ok").update), { "packages updated": 0 });
});

test("a run during an open update PR counts nothing, so the card keeps the last count", () => {
	const open = "update: an update PR is still open: https://github.com/x/y/pull/7. Merge or close it, then run this again.\n";
	// Without an earlier count, the card has no number.
	write("scheduled/update.txt", open);
	assert.deepEqual(record("update", "ok").update.metrics, []);
	write("scheduled/update.txt", "^ a 1.0.0 -> 1.0.1\n^ b 1.0.0 -> 1.0.1\nupdate: main is a\nhttps://github.com/x/y/pull/7\n");
	record("update", "ok");
	write("scheduled/update.txt", open);
	// The result of another step must not change the card.
	for (const step of ["update", "gate"]) {
		const { update } = record(step, "ok");
		assert.equal(update.status, "passed");
		assert.match(update.text, /still open/);
		assert.deepEqual(numbers(update), { "packages updated": 2 });
		assert.deepEqual(values(update.metrics[0]), [2]);
	}
	assert.deepEqual(sql("SELECT value FROM results WHERE metric = 'packages updated'"), ["2.0"]);
});

test("an opened update PR is the text and a link", () => {
	const url = "https://github.com/gihrig/SolidStart-Demo/pull/474";
	write("scheduled/update.txt", `update: main is aaaaaaa. Checkout: /x\ngate: e2e 52 s  ok\n${url}\n`);
	const { update } = record("update", "ok");
	assert.match(update.text, /opened a PR/i);
	assert.deepEqual(links(update), [`Pull request: ${url}`, "Full report: scheduled/update.txt"]);
});

const GATE_FAILED = "gate: failed: grype audit-fe. Run one again: scripts/gate.sh <check>\n";

test("a failed gate or update shows the numbers of the failed run", () => {
	recordAll();
	const hourAgo = Date.now() / 1000 - 3600;
	utimesSync(join(REPORTS, "playwright-report/index.html"), hourAgo, hourAgo);
	write("scheduled/gate.log", gate(33, 2) + GATE_FAILED);
	const { gate: card } = record("gate", "failed", B);
	assert.equal(card.status, "failed");
	assert.equal(card.commit, B);
	assert.equal(card.failure.current, true);
	assert.deepEqual(numbers(card), { "checks passed": 33, "checks failed": 2, "checks in the gate": 35 });
	assert.equal(card.text, "Failed: grype audit-fe.");
	assert.deepEqual(values(card.metrics[0]), [35, 33]);
	// The e2e report is from an earlier run.
	assert.deepEqual(links(card), ["Gate log: scheduled/gate.log"]);
	write("scheduled/update.log", `^ a 1.0.0 -> 1.0.1\n${gate(33, 2)}${GATE_FAILED}update: the gate failed, so no PR opens. Logs: /x\n`);
	const { update, gate: later } = record("update", "failed", B);
	assert.deepEqual(numbers(update), { "packages updated": 1 });
	assert.equal(update.text, "The gate failed, so no PR opens: grype audit-fe.");
	assert.deepEqual(links(update), ["Full report: scheduled/update.log"]);
	// The next step keeps the numbers and the history of the failed gate.
	assert.deepEqual(values(later.metrics[0]), [35, 33]);
	// The update stopped before its gate.
	write("scheduled/update.log", "update: cannot read origin. Is the network up?\n");
	assert.equal(record("update", "failed", B).update.commit, A);
	assert.equal(record("gate", "ok", B).gate.failure, undefined);
});

test("an incomplete run after a failed gate shows the trend and the links of the last good run", () => {
	record("gate", "ok");
	write("scheduled/gate.log", gate(33, 2) + GATE_FAILED);
	record("gate", "failed", B);
	// The failed gate published its end-to-end report.
	const later = Date.now() / 1000 + 60;
	utimesSync(join(REPORTS, "playwright-report/index.html"), later, later);
	write("scheduled/gate.log", "no Postgres server\n");
	const { gate: card } = record("gate", "failed", B);
	assert.equal(card.commit, A);
	assert.deepEqual(values(card.metrics[0]), [35]);
	assert.deepEqual(links(card), ["Gate log: scheduled/gate.txt", "Log of the failed run: scheduled/gate.log"]);
});

test("a failed gate without an earlier pass shows its numbers", () => {
	write("scheduled/gate.log", gate(0, 2) + GATE_FAILED);
	assert.deepEqual(numbers(record("gate", "failed").gate), { "checks passed": 0, "checks failed": 2, "checks in the gate": 2 });
});

test("a step that failed without a full result keeps the last good numbers and commit, and links its log", () => {
	recordAll();
	write("scheduled/gate.log", gate(34, 1));
	const { gate: card } = record("gate", "failed", B);
	assert.equal(card.status, "failed");
	assert.equal(card.failure.commit, B);
	assert.equal(card.commit, A);
	assert.equal(card.failure.current, undefined);
	assert.deepEqual(numbers(card), { "checks passed": 35, "checks failed": 0, "checks in the gate": 35 });
	assert.ok(card.links.some((link) => link.href === "scheduled/gate.log"));
	// The seconds are rounded down, so the log of a short step can look too early.
	const justNow = Date.now() / 1000 - 1;
	utimesSync(join(REPORTS, "scheduled/gate.log"), justNow, justNow);
	const short = record("gate", "failed", B, 0).gate;
	assert.ok(short.links.some((link) => link.href === "scheduled/gate.log"));
	// The log of an earlier run is not the log of this failure.
	const hourAgo = Date.now() / 1000 - 3600;
	utimesSync(join(REPORTS, "scheduled/gate.log"), hourAgo, hourAgo);
	const later = record("gate", "failed", B).gate;
	assert.ok(!later.links.some((link) => link.href === "scheduled/gate.log"));
	assert.equal(record("gate", "ok", B).gate.status, "passed");
});

test("a report that never ran, or whose file is gone, is missing", () => {
	const cards = record("gate", "ok");
	assert.equal(cards.lighthouse.status, "missing");
	assert.deepEqual(cards.lighthouse.links, []);
	recordAll();
	rmSync(join(REPORTS, "lighthouse"), { recursive: true });
	assert.equal(record("gate", "ok").lighthouse.status, "missing");
});

test("a report of an earlier main is old", () => {
	recordAll();
	const cards = record("mutation", "ok", B);
	assert.equal(cards.stryker.status, "passed");
	assert.equal(cards.gate.status, "old");
});

test("a report without its number, or a damaged results file, does not hide the others", () => {
	recordAll();
	write("coverage-backend/summary.json", "{");
	const cards = record("gate", "ok");
	assert.equal(cards["cover-be"].status, "no number");
	assert.deepEqual(numbers(cards.stryker), { score: 83.5, survived: 391 });
	write("scheduled/results.json", "{");
	assert.equal(record("gate", "ok").gate.status, "passed");
});

test("each run adds rows to the database, and the card has the earlier values", () => {
	const first = record("gate", "ok", A).gate;
	assert.deepEqual(values(first.metrics[0]), [35]);
	record("gate", "failed", B);
	write("scheduled/gate.txt", gate(36));
	const { gate: card } = record("gate", "ok", B);
	// A failure has no number, so it is not in the trend.
	assert.deepEqual(values(card.metrics[0]), [35, 36]);
	assert.equal(summary.historyError, undefined);
	assert.deepEqual(sql("SELECT commit_sha, report, result, metric, value FROM results ORDER BY id"), [
		`${A}|gate|passed|checks passed|35.0`,
		`${A}|gate|passed|checks failed|0.0`,
		`${A}|gate|passed|checks in the gate|35.0`,
		`${B}|gate|failed||`,
		`${B}|gate|passed|checks passed|36.0`,
		`${B}|gate|passed|checks failed|0.0`,
		`${B}|gate|passed|checks in the gate|36.0`,
	]);
	assert.deepEqual(sql("PRAGMA integrity_check"), ["ok"]);
});

test("a run that could not save its rows shows no change", () => {
	record("gate", "ok");
	write("scheduled/gate.txt", gate(36));
	record("gate", "ok");
	const modules = join(TMP, "frontend/node_modules");
	rmSync(modules);
	// The same number again, but this run has no row.
	record("gate", "ok");
	symlinkSync(join(SCRIPTS, "../frontend/node_modules"), modules);
	assert.equal(record("geiger", "ok").gate.metrics[0].history, undefined);
});

test("one step adds a row for each number of each of its reports", () => {
	record("mutation", "ok");
	assert.deepEqual(sql("SELECT report, metric, value FROM results ORDER BY id"), [
		"stryker|score|83.5",
		"stryker|survived|391.0",
		"cargo-mutants|score|72.7",
		"cargo-mutants|missed|108.0",
	]);
});

test("without a usable database, the page still has the current results", () => {
	const damage = {
		"not a database": () => writeFileSync(DB, "garbage"),
		// These two make the database library crash or hang.
		"a damaged page": () => {
			const bytes = readFileSync(DB);
			writeFileSync(DB, bytes.fill("X", 4096, 4128));
		},
		"half a file": () => truncateSync(DB, 6000),
		"no package": () => rmSync(join(TMP, "frontend/node_modules")),
	};
	for (const [name, apply] of Object.entries(damage)) {
		rmSync(DB, { force: true });
		record("mutation", "ok");
		// sqlite3 moves the rows from the `-wal` file into the database.
		sql("PRAGMA wal_checkpoint(TRUNCATE)");
		apply();
		const { stryker } = record("mutation", "ok");
		assert.equal(stryker.status, "passed", name);
		assert.deepEqual(numbers(stryker), { score: 83.5, survived: 391 }, name);
		assert.equal(stryker.metrics[0].history, undefined, name);
		assert.ok(summary.historyError, name);
	}
});

test("wrong arguments fail", () => {
	assert.throws(() => execFileSync("bun", [join(TMP, "scripts/report-summary.mjs"), "nope", "ok", A, "1"], { stdio: "pipe" }));
});

for (const name of ["chromium", "firefox", "webkit"]) {
	test(`the page works from file:// in ${name}`, async () => {
		const attack = `<img src=x onerror="document.title='attacked'">`;
		write("scheduled/update.txt", `update: ${attack}\n`);
		// Two runs, so that each number has a trend.
		recordAll();
		recordAll();
		const browser = await playwright[name].launch();
		try {
			const context = await browser.newContext();
			const page = await context.newPage();
			const requests = [];
			const errors = [];
			page.on("request", (request) => requests.push(request.url()));
			page.on("pageerror", (error) => errors.push(error.message));
			const url = pathToFileURL(join(REPORTS, "index.html")).href;
			await page.goto(url);
			const card = (title) =>
				page.locator("article", { has: page.getByRole("heading", { name: title }) });
			const gateCard = card("Full gate");
			await gateCard.getByText("35", { exact: true }).first().waitFor();
			await gateCard.getByText("passed", { exact: true }).waitFor();
			await gateCard.getByText(A.slice(0, 7)).waitFor();
			assert.equal(await gateCard.locator("time").count(), 1);
			assert.equal(await page.locator("article").count(), 12);

			// Two lines for each card: all the facts and the pill, then the links.
			for (const article of await page.locator("article").all()) {
				const box = (selector) => article.locator(selector).first().boundingBox();
				const [title, time, pill, links, trend] = await Promise.all(["h2", "time", ".pill", ".links", ".trend"].map(box));
				const outer = await article.boundingBox();
				const middle = ({ y, height }) => y + height / 2;
				const name = await article.locator("h2").innerText();
				assert.ok(Math.abs(middle(title) - middle(time)) < 6, `${name}: time`);
				assert.ok(Math.abs(middle(title) - middle(pill)) < 6, `${name}: pill`);
				assert.ok(time.x + time.width < pill.x, `${name}: pill is last`);
				assert.ok(outer.x + outer.width - pill.x - pill.width < 32, `${name}: pill is at the right`);
				assert.ok(links.y >= title.y + title.height, `${name}: links`);
				assert.ok(Math.abs(middle(links) - middle(trend)) < 6, `${name}: trend`);
				assert.ok(outer.x + outer.width - trend.x - trend.width < 32, `${name}: trend is at the right`);
				assert.ok(outer.height < 100, `${name}: ${outer.height} px high`);
			}

			// HTML from a report stays text.
			await card("Dependency update").getByText(attack).waitFor();
			assert.equal(await page.locator("img").count(), 0);

			// New data, without a new page.
			write("scheduled/gate.txt", gate(36));
			record("gate", "ok");
			record("lighthouse", "failed", B);
			await page.reload();
			await gateCard.getByText("36", { exact: true }).first().waitFor();
			await gateCard.getByText("old", { exact: true }).waitFor();
			await gateCard.getByText("+1", { exact: true }).first().waitFor();
			// The trend opens a larger graph. One value is from 20 days ago, one from another year.
			const dialog = page.getByRole("dialog");
			sql(`UPDATE results SET run_at = '${daysAgo(20)}' WHERE id = (SELECT min(id) FROM results WHERE report = 'gate')`);
			sql("INSERT INTO results (run_at, commit_sha, report, result, metric, value) SELECT '2020-01-01T00:00:00.000Z', commit_sha, report, result, metric, 30 FROM results WHERE report = 'gate' LIMIT 1");
			record("gate", "ok");
			await page.reload();
			await gateCard.getByRole("button", { name: "trend of checks passed" }).click();
			await dialog.getByRole("heading", { name: "Full gate: checks passed" }).waitFor();
			await dialog.getByRole("img", { name: "All time: 5 values, lowest 30, highest 36, latest 36" }).waitFor();
			await dialog.getByRole("button", { name: "Month" }).click();
			await dialog.getByRole("img", { name: "Month: 4 values, lowest 35" }).waitFor();
			await dialog.getByRole("button", { name: "Week" }).click();
			await dialog.getByRole("img", { name: "Week: 3 values" }).waitFor();
			await dialog.getByRole("button", { name: "Year to date" }).click();
			await dialog.getByRole("img", { name: "Year to date: " }).waitFor();
			await page.keyboard.press("Escape");
			await dialog.waitFor({ state: "hidden" });
			// The two line counts are one number, in two colors.
			const lines = card("Git activity").locator(".metrics div", { hasText: "lines" });
			assert.equal(await lines.count(), 1);
			assert.match(await lines.innerText(), /^lines\s+\+10\s+-4$/);
			const color = (text) => lines.getByText(text, { exact: true }).evaluate((node) => getComputedStyle(node).color);
			assert.equal(await color("+10"), "rgb(110, 231, 183)");
			assert.equal(await color("-4"), "rgb(252, 165, 165)");
			assert.match(await card("Git activity").locator(".metrics").innerText(), /PRs merged\s+1$/);
			// Each number of the card has a graph.
			await card("Git activity").getByRole("button", { name: "trend" }).click();
			await dialog.getByRole("button", { name: "PRs merged" }).click();
			await dialog.getByRole("heading", { name: "Git activity: PRs merged per day" }).waitFor();
			await dialog.getByText("Each point is one day.").waitFor();
			await dialog.getByRole("button", { name: "Close" }).click();
			await card("GitHub Actions minutes").getByRole("button", { name: "trend" }).click();
			await dialog.getByRole("img", { name: /^minutes this month, All time: 12 values/ }).waitFor();
			await dialog.getByRole("button", { name: "Close" }).click();
			await dialog.waitFor({ state: "hidden" });
			await card("Unsafe code").getByText("26,322").waitFor();
			await card("Lighthouse").getByText("failed", { exact: true }).waitFor();
			await card("Lighthouse").getByText("from the last good run").waitFor();

			write("scheduled/gate.log", gate(33, 2) + GATE_FAILED);
			record("gate", "failed", B);
			await page.reload();
			await gateCard.getByText("Failed: grype audit-fe.").waitFor();
			await gateCard.getByText("33", { exact: true }).waitFor();
			await gateCard.getByText("from this failed run").waitFor();

			// The page names a database fault, and still shows the results.
			rmSync(DB);
			writeFileSync(DB, "garbage");
			record("gate", "ok");
			await page.reload();
			await page.getByText(/^No history: /).waitFor();
			await gateCard.getByText("36", { exact: true }).first().waitFor();
			assert.equal(await page.locator("article:first-child .change, article:first-child .trend").count(), 0);

			assert.deepEqual(errors, []);
			assert.deepEqual(requests.filter((request) => !request.startsWith("file:")), []);

			// Each link opens as a page, not as a download.
			write("scheduled/lighthouse.log", "the log");
			await page.reload();
			await gateCard.waitFor();
			const hrefs = await page.locator("article a").evaluateAll((links) => links.map((a) => a.href));
			assert.ok(hrefs.length >= 10);
			for (const href of new Set(hrefs)) {
				const target = await context.newPage();
				await target.goto(href);
				assert.notEqual((await target.locator("body").innerText()).trim(), "", href);
				await target.close();
			}
		} finally {
			await browser.close();
		}
	});
}
