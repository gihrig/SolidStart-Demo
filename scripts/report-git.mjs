// The numbers of the "Git activity" card (#475), from reports/scheduled/git.txt.
// scripts/scheduled-run.sh writes it: the `git log` of `main`, then the job times of
// GitHub Actions (scripts/report-actions.mjs).
//
// Each number is the sum of the 7 days before a point in time. The log has the
// dates, so the history starts at the first commit and has no gap.
// Test: scripts/report-summary.test.mjs
const DAY = 86_400_000;
const WINDOW = 7 * DAY;

// Lock files, the SBOM and documents are not lines of code.
const NOT_CODE =
	/(^|\/)(package-lock\.json|bun\.lock|yarn\.lock|Cargo\.lock|sbom\.cdx\.json)$|\.(md|txt|svg|html)$|(^|\/)(docs|planning)\//;

/** One entry for each commit, oldest first. A merged PR is its merge commit. */
function parse(text) {
	const commits = [];
	for (const line of text.split("\n")) {
		const start = /^commit ([0-9a-f]{40}) (\S+) \[([0-9a-f ]*)\] (.*)$/.exec(line);
		if (start) {
			const [, sha, date, parents, subject] = start;
			const merge = parents.includes(" ");
			const pr = merge && /^Merge pull request #\d+/.test(subject);
			commits.push({ sha, time: Date.parse(date), added: 0, deleted: 0, commits: merge ? 0 : 1, prs: pr ? 1 : 0 });
			continue;
		}
		const [, added, deleted, path] = /^(\d+)\t(\d+)\t(.*)$/.exec(line) ?? [];
		if (path === undefined || NOT_CODE.test(path)) continue;
		commits.at(-1).added += Number(added);
		commits.at(-1).deleted += Number(deleted);
	}
	if (commits.length === 0) throw new Error("no commits in the git log");
	return commits.sort((a, b) => a.time - b.time);
}

/** One entry for each job of GitHub Actions, oldest first. An earlier log has none. */
const parseJobs = (text) =>
	[...text.matchAll(/^job (\S+) (\d+) /gm)]
		.map(([, date, seconds]) => ({ time: Date.parse(date), seconds: Number(seconds) }))
		.sort((a, b) => a.time - b.time);

/** The activity at `now`, and at the start of each earlier day (UTC). */
export function gitActivity(text, now) {
	const commits = parse(text);
	const jobs = parseJobs(text);
	const at = (time) => {
		const total = (entries, key) =>
			entries
				.filter((entry) => entry.time > time - WINDOW && entry.time <= time)
				.reduce((sum, entry) => sum + entry[key], 0);
		const sum = (key) => total(commits, key);
		return {
			"lines added": sum("added"),
			"lines deleted": sum("deleted"),
			commits: sum("commits"),
			"PRs merged": sum("prs"),
			// No value before the first job.
			...(jobs[0]?.time <= time && { "action minutes": Math.round(total(jobs, "seconds") / 60) }),
		};
	};
	const days = [];
	for (let time = (Math.floor(commits[0].time / DAY) + 1) * DAY; time < now; time += DAY) {
		const { sha } = commits.findLast((commit) => commit.time <= time);
		days.push({ run_at: new Date(time).toISOString(), commit_sha: sha, values: at(time) });
	}
	return { values: at(now), days };
}
