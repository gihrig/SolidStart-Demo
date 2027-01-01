// The report summary (#475, ADR-0035): records the result of one report step,
// then writes the data of the local page `reports/index.html`.
//
//   bun scripts/report-summary.mjs <step> <ok|failed> <commit> <seconds>
//
// scripts/scheduled-run.sh and scripts/mutation.sh call it. It runs no tool: it
// reads the last good reports in the git-ignored `reports/`, and the log of a failed
// gate or update.
//
// Output:
//   reports/scheduled/results.json   the last pass and the last failure of each step
//   reports/summary.js               the data of the page
//   reports/reports.db               one row for each number (scripts/report-history.mjs)
//   reports/summaries/<report>.html  the summary of a report without its own HTML page
//   reports/index.html               a copy of scripts/report-summary.html
//
// To add a report, add one entry to REPORTS, and a step that records it. Test: scripts/report-summary.test.mjs
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { actionsMinutes, gitActivity } from "./report-git.mjs";
import { fallowPage, geigerPage, mutantsPage, page } from "./report-pages.mjs";

const SCRIPTS = import.meta.dirname;
const DIR = join(SCRIPTS, "../reports");
const RESULTS = join(DIR, "scheduled/results.json");

// GitHub Free includes $12 each month, and a Linux minute is $0.006. All private repos
// share it. For GitHub Pro ($18), use 3000.
const INCLUDED_MINUTES = 2000;

const read = (path) => readFileSync(join(DIR, path), "utf8");
const round = (value) => Math.round(value * 10) / 10;
/** The first group of `pattern` as a number. No match throws. */
const find = (text, pattern) => {
	const match = pattern.exec(text);
	if (!match) throw new Error(`no match for ${pattern}`);
	return Number(match[1]);
};
/** The part of a Markdown text from the heading `title` to the next `## `. */
const section = (text, title) => {
	const part = text.split(/^## /m).find((candidate) => candidate.startsWith(title));
	if (part === undefined) throw new Error(`no section "${title}"`);
	return part;
};
const metric = (name, value, unit = "") => {
	if (!Number.isFinite(value)) throw new Error(`"${name}" is not a number`);
	return { name, value: round(value), unit };
};

/** The names of the failed checks, from the last line of the gate. None if it did not finish. */
const failedChecks = (text) => [...text.matchAll(/^gate: failed: (.+)\. Run one again/gm)].at(-1)?.[1];
const gateMetrics = (text, failed) => {
	const passed = text.match(/^gate: \S+ +\d+ s {2}ok$/gm)?.length ?? 0;
	return [
		metric("checks passed", passed || failed ? passed : NaN),
		metric("checks failed", failed),
		metric("checks in the gate", passed + failed),
	];
};
/**
 * The first form is from cargo, the second one from bun, and the third one from
 * scripts/bun-pin.sh. The first two can end with a note about a newer version.
 */
const updateMetrics = (text) => [
	{
		...metric(
			"packages updated",
			text.match(/^ +Updating \S+ v\S+ -> v\S+(?: \(.*\))?$|^\^ \S+ \S+ -> \S+(?: \(.*\))?$|^bun-pin: bun \S+ -> \S+$/gm)?.length ?? 0,
		),
		label: "newer than main",
	},
];

/**
 * One entry is one card. `step` is the step that makes the report. `links` are
 * its files, in the order of the page. `summary` returns the body of the page that
 * scripts/report-pages.mjs makes for a report without one; its link is the first.
 * `read` returns the numbers, main number first (`label` is a short name for the card), and possibly a text, a link that
 * goes first, and `days`: the numbers of earlier days, for the history. A number with
 * its own `history` does not get the one of the database; `daily` tells that it has one
 * value for each day. `keep` has the numbers that this run did not count: the card
 * shows their last value from the database. `note` tells how to read the graph.
 * `readFailed` returns the numbers and the text of a failed run from its log, or
 * nothing if the run has no full result. Without it, the card keeps the last good numbers.
 */
const REPORTS = [
	{
		id: "gate",
		title: "Full gate",
		step: "gate",
		note: "The list of checks can change. Then \"checks passed\" changes too, also if no check fails.",
		links: { "End-to-end tests": "playwright-report/index.html", "Gate log": "scheduled/gate.txt" },
		read: () => ({ metrics: gateMetrics(read("scheduled/gate.txt"), 0) }),
		readFailed: (text) => {
			const checks = failedChecks(text);
			return checks && { metrics: gateMetrics(text, checks.split(" ").length), text: `Failed: ${checks}.` };
		},
	},
	{
		id: "update",
		title: "Dependency update",
		step: "update",
		note: "Each point counts all versions that are newer than main. A run during an open update PR counts nothing and adds no point.",
		links: { "Full report": "scheduled/update.txt" },
		read: () => {
			const text = read("scheduled/update.txt");
			const url = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/m.exec(text)?.[0];
			const metrics = updateMetrics(text);
			if (url) return { metrics, text: "Opened a PR.", link: { name: "Pull request", href: url } };
			const said = text.match(/^update: .*$/gm)?.at(-1);
			if (!said) throw new Error("no message");
			// scripts/update-pr.sh stops before the updates, so 0 is not a result.
			if (said.startsWith("update: an update PR is still open:"))
				return { metrics: [], keep: metrics, text: said.slice("update: ".length) };
			return { metrics, text: said.slice("update: ".length) };
		},
		readFailed: (text) => {
			// Another failure can come before the updates, so its count is not a result.
			const checks = failedChecks(text);
			return checks && { metrics: updateMetrics(text), text: `The gate failed, so no PR opens: ${checks}.` };
		},
	},
	{
		id: "git",
		title: "Git activity",
		step: "git",
		note: "Each point is one day. The last day is not complete.",
		links: { "Full report": "scheduled/git.txt" },
		read: ({ finished }) => {
			const activity = gitActivity(read("scheduled/git.txt"), Date.parse(finished));
			// The page shows the metrics with a `sign` as one number: "lines +10 -4".
			const show = {
				"lines added": { label: "lines", sign: "+" },
				"lines deleted": { label: "lines", sign: "-" },
			};
			return {
				metrics: activity.map(({ name, value, history }) => ({ ...metric(name, value), ...show[name], history, daily: true })),
				text: "Last 7 days.",
			};
		},
	},
	{
		id: "actions",
		title: "GitHub Actions minutes",
		step: "git",
		note: "Cumulative total since the start of the month (UTC). These are GitHub minutes billed for a private repo.",
		links: { "Full report": "scheduled/git.txt" },
		read: ({ finished }) => {
			const { values, days } = actionsMinutes(read("scheduled/git.txt"), Date.parse(finished));
			return {
				metrics: Object.entries(values).map(([name, value]) => ({ ...metric(name, value), label: name.replace("minutes ", "").replace("month ", "") })),
				text: `Private limit: ${INCLUDED_MINUTES.toLocaleString("en-US")}.`,
				days,
			};
		},
	},
	{
		id: "cover-fe",
		title: "Front-end coverage",
		step: "cover-fe",
		links: { "Full report": "coverage/index.html" },
		read: () => {
			// The first `metrics` element holds the totals of the project.
			const totals = /<metrics [^>]*>/.exec(read("coverage/clover.xml"))?.[0] ?? "";
			const percent = (name) =>
				(100 * find(totals, new RegExp(` covered${name}="(\\d+)"`))) /
				find(totals, new RegExp(` ${name}="(\\d+)"`));
			return {
				metrics: [
					// The Clover file has the line counts in its `statements` attributes.
					metric("lines", percent("statements"), "%"),
					metric("branches", percent("conditionals"), "%"),
					metric("functions", percent("methods"), "%"),
				],
			};
		},
	},
	{
		id: "cover-be",
		title: "Back-end coverage",
		step: "cover-be",
		links: { "Full report": "coverage-backend/index.html" },
		read: () => {
			const { totals } = JSON.parse(read("coverage-backend/summary.json")).data[0];
			return {
				metrics: ["lines", "functions", "regions"].map((name) => metric(name, totals[name].percent, "%")),
			};
		},
	},
	{
		id: "lighthouse",
		title: "Lighthouse",
		step: "lighthouse",
		links: { "Full report": "lighthouse/lighthouse-report.html" },
		read: () => {
			const json = /__LIGHTHOUSE_JSON__ = (\{.*\});<\/script>/s.exec(read("lighthouse/lighthouse-report.html"));
			const { categories } = JSON.parse(json[1]);
			// A category that Lighthouse cannot measure has the score null.
			const score = (name, id) => metric(name, 100 * (categories[id].score ?? NaN));
			return {
				metrics: [
					score("performance", "performance"),
					score("accessibility", "accessibility"),
					score("best practices", "best-practices"),
					score("SEO", "seo"),
				],
			};
		},
	},
	{
		id: "stryker",
		title: "Front-end mutation tests",
		step: "mutation",
		links: { Summary: "mutation/stryker/index.html", "Full report": "mutation/summary.md" },
		read: () => {
			const text = section(read("mutation/summary.md"), "Stryker");
			return {
				metrics: [
					metric("score", find(text, /Score: ([\d.]+)%/), "%"),
					// Stryker lists only the states that occur.
					metric("survived", Number(/\| Survived \| (\d+)/.exec(text)?.[1] ?? 0)),
				],
			};
		},
	},
	{
		id: "cargo-mutants",
		title: "Back-end mutation tests",
		step: "mutation",
		links: { "Full report": "mutation/summary.md" },
		summary: () => {
			const shards = readdirSync(join(DIR, "mutation/cargo-mutants")).filter((name) => name.startsWith("shard-"));
			return mutantsPage(shards.map((name) => JSON.parse(read(`mutation/cargo-mutants/${name}/mutants.out/outcomes.json`))));
		},
		read: () => {
			const text = section(read("mutation/summary.md"), "cargo-mutants");
			return {
				metrics: [
					metric("score", find(text, /Score: ([\d.]+)%/), "%"),
					metric("missed", find(text, /\| missed \| (\d+)/)),
				],
			};
		},
	},
	{
		id: "fallow-fe",
		title: "Front-end dead code",
		step: "fallow-fe",
		links: { "Full report": "scheduled/fallow-fe.txt" },
		summary: () => fallowPage(read("scheduled/fallow-fe.txt")),
		read: () => {
			const text = read("scheduled/fallow-fe.txt");
			const count = (title, none, some) => {
				const part = section(text, title);
				return none.test(part) ? 0 : find(part, some);
			};
			return {
				metrics: [
					metric("dead-code issues", count("Fallow codebase", /No issues found/, /\*\*(\d+) issues?/)),
					metric("complex functions", count("Fallow health", /No functions exceed/, /\*\*(\d+) functions? exceed/)),
					metric("clone groups", count("Fallow duplication", /No code duplication/, /\*\*(\d+) clone groups?/)),
				],
			};
		},
	},
	{
		id: "fallow-be",
		title: "Back-end dead code",
		step: "fallow-be",
		links: { "Full report": "scheduled/fallow-be.txt" },
		summary: () => fallowPage(read("scheduled/fallow-be.txt")),
		read: () => {
			const text = read("scheduled/fallow-be.txt");
			const complex = text.match(/ cyclomatic \d+ cognitive \d+ \(/g)?.length;
			return {
				metrics: [
					metric("dependency issues", /^No issues found/m.test(text) ? 0 : find(text, /^(\d+) issues?$/m)),
					metric("complex functions", complex ?? (/No function is over a limit/.test(text) ? 0 : NaN)),
				],
			};
		},
	},
	{
		id: "geiger",
		title: "Unsafe code",
		step: "geiger",
		links: { "Full report": "scheduled/geiger.txt" },
		summary: () => geigerPage(read("scheduled/geiger.txt")),
		read: () => {
			// The line of totals has five used/found pairs and no crate name.
			const totals = /^(\d+)\/\d+ +(\d+)\/\d+(?: +\d+\/\d+){3} *$/m.exec(read("scheduled/geiger.txt"));
			return {
				metrics: [
					metric("unsafe expressions used", Number(totals[2])),
					metric("unsafe functions used", Number(totals[1])),
				],
			};
		},
	},
];

const written = (href) => statSync(join(DIR, href), { throwIfNoEntry: false })?.mtimeMs ?? 0;
/** Tells if `run` or a later one wrote the file. The caller rounds the seconds down, and this script starts after the step. */
const isFrom = (href, run) => written(href) >= Date.parse(run.finished) - 1000 * (run.seconds + 5);
/** Tells if a run after `run` wrote the file. */
const isAfter = (href, run) => written(href) > Date.parse(run.finished) + 5000;

/** The data of one card. */
function card({ id, title, step, note, links, summary, read: readReport, readFailed }, { main, steps }) {
	const { passed, failure } = steps[step] ?? {};
	const files = Object.entries(links).map(([name, href]) => ({ name, href }));
	const log = `scheduled/${step}.log`;
	// A `cgs mutation` by hand writes no log, so an earlier one is not its log.
	const hasLog = failure && isFrom(log, failure);
	const failed = hasLog && readFailed?.(read(log));
	if (failed) {
		const ofRun = files
			.map(({ name, href }) => ({ name, href: href === `scheduled/${step}.txt` ? log : href }))
			// A run that did not get to a report leaves the one of an earlier run.
			.filter(({ href }) => isFrom(href, failure));
		return { id, title, note, ...failure, ...failed, status: "failed", failure: { ...failure, current: true }, links: ofRun };
	}
	const result = { id, title, note, metrics: [], links: [], ...passed };
	const complete = files.every(({ href }) => existsSync(join(DIR, href)));
	if (!passed || !complete) {
		result.status = "missing";
	} else {
		result.status = passed.commit === main ? "passed" : "old";
		// A failed gate replaces the end-to-end report. It does not belong to the last good run.
		result.links = failure ? files.filter(({ href }) => !isAfter(href, passed)) : files;
		try {
			const { link, ...numbers } = readReport(passed);
			Object.assign(result, numbers);
			if (link) result.links.unshift(link);
		} catch (error) {
			console.error(`report-summary: ${id}: ${error.message}`);
			result.status = "no number";
		}
		if (summary) {
			const href = `summaries/${id}.html`;
			try {
				const about = `Commit ${passed.commit.slice(0, 7)}, ${new Date(passed.finished).toLocaleString("en-US")}`;
				writeWhole(join(DIR, href), page(title, about, summary()));
				result.links.unshift({ name: "Summary", href });
			} catch (error) {
				// The card and its full report stay.
				console.error(`report-summary: no summary of ${id}: ${error.message}`);
			}
		}
	}
	if (failure) {
		result.status = "failed";
		result.failure = failure;
		if (hasLog) result.links.push({ name: "Log of the failed run", href: log });
	}
	return result;
}

/**
 * Adds the results of this run to the database. Returns the earlier values of each
 * number, or the reason why there are none. In its own process with a time limit: a
 * damaged file can crash the database library, or make it hang. `--no-install`:
 * without it, Bun downloads a missing package and ignores the pinned version.
 */
function saveHistory(input) {
	const { status, signal, stdout, stderr } = spawnSync(
		process.execPath,
		["--no-install", join(SCRIPTS, "report-history.mjs"), join(DIR, "reports.db")],
		{ input: JSON.stringify(input), encoding: "utf8", maxBuffer: Infinity, timeout: 10_000, killSignal: "SIGKILL" },
	);
	if (status === 0) return { history: JSON.parse(stdout) };
	console.error(`report-summary: no history (exit ${status ?? signal}): ${stderr}`);
	return { historyError: "this run could not use the database reports/reports.db. The run printed the reason." };
}

/** The rows of one card: one for each number, or one row without a number. */
function historyRows({ id, metrics, failure }) {
	const row = { run_at: run.finished, commit_sha: commit, report: id, result: result === "ok" ? "passed" : "failed" };
	// The numbers of the last good run are not from this run.
	if ((failure && !failure.current) || metrics.length === 0) return [{ ...row, metric: null, value: null }];
	return metrics.map(({ name, value }) => ({ ...row, metric: name, value }));
}

/** The rows of the earlier days. The database adds only the days that it does not have. */
const dayRows = ({ id, days = [] }) =>
	days.flatMap(({ run_at, commit_sha, values }) =>
		Object.entries(values).map(([name, value]) => ({ run_at, commit_sha, report: id, result: "passed", metric: name, value })),
	);

function readResults() {
	try {
		return JSON.parse(readFileSync(RESULTS, "utf8"));
	} catch {
		// Missing or damaged. The next run of each step fills it again.
		return { steps: {} };
	}
}

/** A reader never sees half a file. */
function writeWhole(path, text) {
	// Two steps can record a stopped run at the same time.
	const part = `${path}.${process.pid}.tmp`;
	writeFileSync(part, text);
	renameSync(part, path);
}

const [step, result, commit, seconds] = process.argv.slice(2);
if (
	!REPORTS.some((report) => report.step === step) ||
	!["ok", "failed"].includes(result) ||
	!/^[0-9a-f]{40}$/.test(commit) ||
	!/^\d+$/.test(seconds)
) {
	console.error("usage: bun scripts/report-summary.mjs <step> <ok|failed> <commit> <seconds>");
	process.exit(2);
}

for (const name of ["scheduled", "summaries"]) mkdirSync(join(DIR, name), { recursive: true });
const results = readResults();
const run = { commit, finished: new Date().toISOString(), seconds: Number(seconds) };
results.main = commit;
// A pass clears the failure. A failure keeps the last pass.
results.steps[step] = result === "ok" ? { passed: run } : { ...results.steps[step], failure: run };
writeWhole(RESULTS, `${JSON.stringify(results, null, "\t")}\n`);

const reports = REPORTS.map((report) => card(report, results));
const ofStep = reports.filter((_, index) => REPORTS[index].step === step);
const { history, historyError } = saveHistory({
	rows: ofStep.flatMap(historyRows),
	earlier: result === "ok" ? ofStep.flatMap(dayRows) : [],
});
for (const card of reports) {
	const { id, metrics, finished, keep = [] } = card;
	delete card.days;
	delete card.keep;
	for (const number of keep) {
		const saved = (history?.[id]?.[number.name] ?? []).filter(([at]) => at <= finished);
		if (saved.length > 0) metrics.push({ ...number, value: saved.at(-1)[1], history: saved });
	}
	for (const number of metrics) {
		if (number.history) continue;
		const saved = history?.[id]?.[number.name] ?? [];
		// The history ends at the run of this number. A later failed run can have a value too.
		// If the run could not save its rows, there is no such value.
		const end = saved.findLastIndex(([at]) => at === finished);
		if (end >= 0) number.history = saved.slice(0, end + 1);
	}
}
const summary = { main: commit, updated: run.finished, historyError, reports };
writeWhole(join(DIR, "summary.js"), `window.reportSummary = ${JSON.stringify(summary, null, "\t")};\n`);
copyFileSync(join(SCRIPTS, "report-summary.html"), join(DIR, "index.html"));
