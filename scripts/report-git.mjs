// The numbers of the "Git activity" and "GitHub Actions" cards (#475), from reports/scheduled/git.txt.
// scripts/scheduled-run.sh writes it: the `git log` of `main`, then the job times of
// GitHub Actions (scripts/report-actions.mjs).
//
// "Git activity" shows the sum of the last 7 days, and its graph has one value for each
// day. Each number of "GitHub Actions" is for one month, as on a bill. The log has the
// dates, so the history starts at the first commit or job and has no gap.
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

/**
 * One entry for each job of GitHub Actions, oldest first. As on a bill, each job
 * rounds up to a full minute, and a Dependabot job is free.
 */
const parseJobs = (text) =>
	[...text.matchAll(/^job (\S+) (\d+) (.*)$/gm)]
		.map(([, date, seconds, name]) => ({ time: Date.parse(date), minutes: name === "Dependabot" ? 0 : Math.ceil(Number(seconds) / 60) }))
		.sort((a, b) => a.time - b.time);

/** The sum of `key` after the time `from`, up to and including `to`. */
const total = (entries, key, from, to) =>
	entries.filter(({ time }) => time > from && time <= to).reduce((sum, entry) => sum + entry[key], 0);

/** The values of `at` at the start of each day (UTC) from the time `first` to `now`. */
function eachDay(commits, first, now, at) {
	const days = [];
	for (let time = (Math.floor(first / DAY) + 1) * DAY; time < now; time += DAY) {
		const { sha } = commits.findLast((commit) => commit.time <= time) ?? commits[0];
		days.push({ run_at: new Date(time).toISOString(), commit_sha: sha, values: at(time) });
	}
	return days;
}

/** Each number with its `value`, the sum of the 7 days before `now`, and its `history`: the sum of each day (local time). */
export function gitActivity(text, now) {
	const commits = parse(text);
	const keys = { "lines added": "added", "lines deleted": "deleted", commits: "commits", "PRs merged": "prs" };
	const startOfDay = (time) => new Date(time).setHours(0, 0, 0, 0);
	const days = new Map();
	// A day can have 23 or 25 hours, so `setDate` finds the next one.
	for (let day = startOfDay(commits[0].time); day <= now; day = new Date(day).setDate(new Date(day).getDate() + 1))
		days.set(day, { added: 0, deleted: 0, commits: 0, prs: 0 });
	for (const commit of commits) {
		const day = days.get(startOfDay(commit.time));
		// A commit can be newer than the run.
		if (day) for (const key of Object.values(keys)) day[key] += commit[key];
	}
	return Object.entries(keys).map(([name, key]) => ({
		name,
		value: total(commits, key, now - WINDOW, now),
		history: [...days].map(([day, sums]) => [new Date(day).toISOString(), sums[key]]),
	}));
}

/** The billable minutes of the month (UTC) at `now`, and at the start of each earlier day. */
export function actionsMinutes(text, now) {
	const jobs = parseJobs(text);
	if (jobs.length === 0) throw new Error("no job times in the git log");
	const at = (time) => {
		// The start of the first day of a month completes the month before it.
		const day = new Date(time - 1);
		const [start, end] = [0, 1].map((next) => Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + next));
		const used = total(jobs, "minutes", start, time);
		// The rest of the month at the rate of the last 7 days.
		const rest = (total(jobs, "minutes", time - WINDOW, time) * (end - time)) / WINDOW;
		return { "minutes this month": used, "month forecast": Math.round(used + rest) };
	};
	return { values: at(now), days: eachDay(parse(text), jobs[0].time, now, at) };
}
