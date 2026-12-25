// The "Summary" pages of the reports that have no HTML page of their own (#475).
// scripts/report-summary.mjs writes them to reports/summaries/. Each function gets
// the report and returns the HTML body. Like reports/index.html, a page needs no
// server and loads nothing from the network.
// Test: scripts/report-summary.test.mjs

/** Text from a report can contain HTML. */
const escape = (value) =>
	String(value).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const count = (value) => value.toLocaleString("en-US");

/** `head` holds texts. `rows` holds HTML cells; the first one is the row's name. */
const table = (head, rows, className = "") =>
	`<div class="scroll"><table class="${className}"><thead><tr>${head.map((name) => `<th>${name}</th>`).join("")}</tr></thead><tbody>${rows
		.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`)
		.join("")}</tbody></table></div>`;

export const page = (title, about, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)} — SolidStart Demo</title>
<style>
:root { color-scheme: dark; }
* { box-sizing: border-box; margin: 0; }
body { background: #020617; color: #f1f5f9; font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; max-width: 80rem; margin: 0 auto; padding: 2rem 1.5rem; }
h1, h2 { font-family: ui-serif, Georgia, serif; font-weight: 400; }
h1 { font-size: 2.25rem; line-height: 1.2; }
h2 { font-size: 1.25rem; margin: 2rem 0 .5rem; }
h3 { font-size: 1rem; margin: 1rem 0 .25rem; }
p { margin: .5rem 0; }
a { color: #a5b4fc; }
.about, th { color: #94a3b8; }
.scroll { overflow-x: auto; margin: .75rem 0; border: 1px solid #1e293b; border-radius: .75rem; background: #0f172a; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: .375rem .75rem; text-align: right; border-top: 1px solid #1e293b; font-variant-numeric: tabular-nums; }
thead th { border-top: 0; font-weight: 500; font-size: .8125rem; }
th:first-child, td:first-child, .text td, .text th { text-align: left; overflow-wrap: anywhere; }
code, pre { font: .8125rem/1.6 ui-monospace, SFMono-Regular, Menlo, monospace; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; padding: .75rem; border: 1px solid #1e293b; border-radius: .75rem; background: #0f172a; }
meter { width: 8rem; vertical-align: middle; }
.score { display: inline-block; width: 3.5rem; }
details { margin: .25rem 0; }
summary { cursor: pointer; }
</style>
</head>
<body>
<p><a href="../index.html">All reports</a></p>
<h1>${escape(title)}</h1>
<p class="about">${escape(about)}</p>
${body}
</body>
</html>
`;

/** `shards` holds the parsed outcomes.json of each cargo-mutants shard. */
export function mutantsPage(shards) {
	const empty = () => ({ caught: 0, missed: 0, timeout: 0, unviable: 0, names: [] });
	const key = { CaughtMutant: "caught", MissedMutant: "missed", Timeout: "timeout", Unviable: "unviable" };
	const all = empty();
	const files = new Map();
	for (const { scenario, summary } of shards.flatMap((shard) => shard.outcomes)) {
		// The baseline is the test run without a mutant.
		if (!scenario.Mutant) continue;
		const { file, name } = scenario.Mutant;
		if (!key[summary]) throw new Error(`unknown outcome "${summary}"`);
		if (!files.has(file)) files.set(file, empty());
		const entry = files.get(file);
		entry[key[summary]]++;
		all[key[summary]]++;
		if (summary === "MissedMutant") entry.names.push(name.slice(file.length + 1));
	}
	// As cargo-mutants and scripts/mutation-report.sh: an unviable mutant does not count.
	const row = (name, { caught, missed, timeout, unviable }) => {
		const tested = caught + timeout + missed;
		const score = (100 * (caught + timeout)) / tested;
		const bar = `<meter min="0" max="100" low="60" high="80" optimum="100" value="${score}"></meter> <span class="score">${score.toFixed(1)}%</span>`;
		return [name, tested ? bar : "n/a", ...[caught, missed, timeout, unviable, tested + unviable].map(count)];
	};
	const sorted = [...files].sort(([a], [b]) => a.localeCompare(b));
	return `${table(
		["File", "Score", "Caught", "Missed", "Timeout", "Unviable", "Total"],
		[row("<strong>All files</strong>", all), ...sorted.map(([file, entry]) => row(`<code>${escape(file)}</code>`, entry))],
	)}
<p class="about">Score = (caught + timeout) / (caught + timeout + missed). An unviable mutant does not compile, so it does not count.</p>
<h2>Missed mutants (${count(all.missed)})</h2>
${sorted
	.filter(([, { names }]) => names.length > 0)
	.map(
		([file, { names }]) =>
			`<details><summary><code>${escape(file)}</code> (${names.length})</summary><pre>${names
				.sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
				.map(escape)
				.join("\n")}</pre></details>`,
	)
	.join("\n")}`;
}

export function geigerPage(text) {
	const kinds = ["Functions", "Expressions", "Impls", "Traits", "Methods"];
	const used = (pairs) => pairs.trim().split(/ +/).map((pair) => Number(pair.split("/")[0]));
	// The tree names a crate once for each crate that uses it.
	const crates = new Map();
	for (const [, pairs, name] of text.matchAll(/^((?:\d+\/\d+ +){5})(?::\)|\?|!) +[│├└─ ]*(\S.*)$/gm)) crates.set(name, used(pairs));
	const totals = /^((?:\d+\/\d+ *){5})$/m.exec(text);
	if (!totals) throw new Error("no line of totals");
	const unsafe = [...crates].filter(([, numbers]) => numbers.some(Boolean)).sort(([, a], [, b]) => b[1] - a[1]);
	return `<p>${count(unsafe.length)} of ${count(crates.size)} crates have unsafe code that the build uses.</p>
${table(
	["Crate", ...kinds],
	[
		["<strong>All crates</strong>", ...used(totals[1]).map(count)],
		...unsafe.map(([name, numbers]) => [`<code>${escape(name)}</code>`, ...numbers.map(count)]),
	],
)}
<p class="about">Each number is the unsafe code that the build uses. The crate with the most expressions is first.</p>`;
}

/** Code, bold text and links, in that order. A link becomes its text: the page has no outside link. */
const inline = (text) =>
	escape(text)
		.replace(/\[((?:`[^`]*`|[^\]`])*)\]\([^)]*\)/g, "$1")
		.replace(/`([^`]*)`/g, "<code>$1</code>")
		.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");

/** The small part of Markdown that fallow writes. All other lines stay text. */
function markdown(text) {
	const html = [];
	let rows = [];
	let code;
	const endTable = () => {
		if (rows.length > 0) html.push(table(rows[0], rows.slice(1), "text"));
		rows = [];
	};
	for (const raw of text.split("\n")) {
		if (raw.startsWith("```")) {
			if (code) html.push(`<pre>${escape(code.join("\n"))}</pre>`);
			code = code ? undefined : [];
			continue;
		}
		if (code) {
			code.push(raw);
			continue;
		}
		if (raw.startsWith("|")) {
			if (!/^[|:\- ]+$/.test(raw)) rows.push(raw.split("|").slice(1, -1).map((cell) => inline(cell.trim())));
			continue;
		}
		endTable();
		const heading = /<summary>(?:<strong>)?(.*?)(?:<\/strong>)?<\/summary>/.exec(raw);
		const line = raw.replace(/^> ?/, "").trim();
		if (heading) html.push(`<h3>${inline(heading[1])}</h3>`);
		else if (line && !/^(\[!\w+\]|---|<\/?details>)$/.test(line)) html.push(`<p>${inline(line)}</p>`);
	}
	endTable();
	return html.join("\n");
}

/** The findings of cargo-fallow, which has no Markdown output, as tables. */
function cargoFallow(text) {
	const complex = [...text.matchAll(/^ +(\S+:\d+) (.+) cyclomatic (\d+) cognitive (\d+) \((\w+), (\d+) lines\)$/gm)];
	const dependencies = [];
	let file = "";
	for (const line of text.split("\n")) {
		file = /^ +(\S+\.toml)$/.exec(line)?.[1] ?? file;
		const [, number, name, problem] = /^ +:(\d+) (\S+) (.*)$/.exec(line) ?? [];
		if (name) dependencies.push([`${file}:${number}`, name, problem]);
	}
	const cells = (rows) => rows.map(([place, name, ...rest]) => [place, name].map((cell) => `<code>${escape(cell)}</code>`).concat(rest.map(escape)));
	return [
		dependencies.length > 0 ? table(["File", "Dependency", "Problem"], cells(dependencies), "text") : "",
		complex.length > 0
			? table(["Function at", "Name", "Cyclomatic", "Cognitive", "Severity", "Lines"], cells(complex.map((match) => match.slice(1))), "text")
			: "",
	].join("");
}

/** The sections of a fallow report, without the output of `cgs` and `bun install`. */
export function fallowPage(text) {
	const [report] = text.split(/^Scripts Performance$/m);
	const sections = report.split(/^## /m).slice(1);
	if (sections.length === 0) throw new Error("no section");
	return sections
		.map((section) => {
			const end = section.indexOf("\n");
			// cargo-fallow writes its progress first.
			const body = section.slice(end).replace(/^(Resolving|Building|Reading|Checking|Measuring) .*\n/gm, "");
			return `<h2>${escape(section.slice(0, end))}</h2>\n${cargoFallow(body)}${markdown(body)}`;
		})
		.join("\n");
}
