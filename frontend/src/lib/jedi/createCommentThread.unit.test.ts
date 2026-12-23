import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { createMemo, createRoot, createSignal, flush, refresh } from "solid-js";
import { Channel } from "~/lib/channel";
import { createMemoryFeed, type MemoryFeed } from "~/lib/feed.memory";
import type { CommentApi } from "~/lib/jedi/jedi-api";
import { trustedUrl } from "~/lib/sanitizeUrl";
import type { CommentViewWire } from "~/types/backend";
import type { CommentView } from "~/types/jedi";
import {
	CAPTION_COMMENT_TARGET,
	createCommentThread,
	POST_COMMENT_TARGET,
	type CommentTarget,
	type CommentThreadState,
} from "./createCommentThread";

// The Comment thread of the Post shown (#124). This seam test drives the
// factory with the id of the Post shown and a stateful fake back-end. The thread
// holds its Subscription on a memory Feed (ADR-0028), so each Event and each
// resync goes through the real Feed core; `createJediPage.unit.test.ts` covers
// the view-model's wiring around it.

// A time `seconds` after a fixed moment, as the wire writes it: trailing zeros
// trimmed. A Comment is made `id` seconds in, so a higher id is newer.
const at = (seconds: number) =>
	new Date(Date.UTC(2026, 9, 10, 12, 0, seconds)).toISOString().replace(".000Z", "Z");

const comment = (id: number, parentId: number, content: string, authorId = 2): CommentView => ({
	id,
	parentId,
	author: { id: authorId, name: `user${authorId}`, avatarUrl: trustedUrl("") },
	contentHtml: content,
	ctime: at(id),
	mtime: at(id),
});

// The wire view a Feed Event carries.
const wire = (c: CommentView): CommentViewWire => ({
	id: c.id,
	parent_id: c.parentId,
	author: { id: c.author.id, name: c.author.name, avatar_url: null },
	content_html: c.contentHtml,
	ctime: c.ctime,
	mtime: c.mtime,
});

// A promise the test settles by hand, to hold a back-end call in flight.
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

// A stateful fake back-end: the threads by Post id, newest first. Each write
// changes the thread, so a later read sees it.
let threads: Map<number, CommentView[]>;
let nextId: number;
const listMock = vi.fn<CommentApi["list"]>();
const addMock = vi.fn<CommentApi["add"]>();
const updateMock = vi.fn<CommentApi["update"]>();
const removeMock = vi.fn<CommentApi["remove"]>();
const api: CommentApi = {
	list: listMock,
	add: addMock,
	update: updateMock,
	remove: removeMock,
	source: () => Promise.reject(new Error("not used here")),
};
beforeEach(() => {
	threads = new Map([
		[1, [comment(11, 1, "second"), comment(10, 1, "first")]],
		[2, [comment(20, 2, "other post")]],
	]);
	nextId = 100;
	const find = (id: number) => [...threads.values()].flat().find((c) => c.id === id);
	listMock.mockReset();
	listMock.mockImplementation((postId) =>
		Promise.resolve((threads.get(postId) ?? []).map((c) => ({ ...c }))),
	);
	addMock.mockReset();
	addMock.mockImplementation((postId, content) => {
		const added = comment(nextId++, postId, content);
		threads.set(postId, [added, ...(threads.get(postId) ?? [])]);
		return Promise.resolve({ ...added });
	});
	updateMock.mockReset();
	updateMock.mockImplementation((id, content) => {
		const found = find(id)!;
		found.contentHtml = content;
		return Promise.resolve({ ...found });
	});
	removeMock.mockReset();
	removeMock.mockImplementation((id) => {
		for (const [postId, list] of threads) {
			threads.set(
				postId,
				list.filter((c) => c.id !== id),
			);
		}
		return Promise.resolve();
	});
});

interface Harness {
	thread: CommentThreadState;
	/** The memory Feed the thread holds its Subscription on (ADR-0028). */
	mem: MemoryFeed;
	select: (id: number | undefined) => void;
}

// Drop the wire and connect it again: the Feed core replays each held Channel,
// then calls each holder's resync.
// A drop and a reconnect are two events, each with its own flush.
const reconnect = (mem: MemoryFeed) => {
	mem.setConnected(false);
	flush();
	mem.setConnected(true);
	flush();
};

// The panel starts open, unless a test asks for it closed. The wire connects
// before the thread is made, so the first connect calls no resync. With
// `feed: false`, the thread has no Feed, as on the anonymous landing page.
async function withThread(
	run: (h: Harness) => Promise<void>,
	{
		open = true,
		target = POST_COMMENT_TARGET,
		feed = true,
	}: { open?: boolean; target?: CommentTarget; feed?: boolean } = {},
) {
	const mem = createMemoryFeed();
	mem.setConnected(true);
	flush();
	// The thread is made under an owner, as in a component. The test drives it
	// from outside, as event handlers do.
	const [postId, select] = createSignal<number | undefined>(1);
	const { thread, dispose } = createRoot((dispose) => {
		const { thread, connectFeed } = createCommentThread({ parentId: postId, api, target });
		if (feed) connectFeed(mem.feed);
		return { thread, dispose };
	});
	thread.setOpen(open);
	flush();
	try {
		await run({ thread, mem, select });
	} finally {
		dispose();
	}
}

// Each read helper flushes first: a read sees the writes before it only after
// the flush, as the view does on its next update.
const rows = (thread: CommentThreadState) => {
	flush();
	return thread.comments();
};
const held = (mem: MemoryFeed) => {
	flush();
	return mem.held();
};
const isOpen = (thread: CommentThreadState) => {
	flush();
	return thread.open();
};
const contents = (thread: CommentThreadState) => rows(thread)?.map((c) => c.contentHtml);

describe("createCommentThread — the open state (lazy thread)", () => {
	it("makes no read and merges no Event while the panel is closed", () =>
		withThread(
			async ({ thread, mem }) => {
				await tick();
				expect(isOpen(thread)).toBe(false);
				expect(listMock).not.toHaveBeenCalled();

				mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
				reconnect(mem); // the resync call after a (re)connect
				await tick();
				expect(listMock).not.toHaveBeenCalled();
				expect(rows(thread)).toBeUndefined();
			},
			{ open: false },
		));

	it("loads on open, and drops the rows on close", () =>
		withThread(
			async ({ thread }) => {
				thread.setOpen(true);
				await tick();
				expect(contents(thread)).toEqual(["second", "first"]);

				thread.setOpen(false);
				expect(rows(thread)).toBeUndefined();
				thread.setOpen(true);
				expect(rows(thread), "no stale rows while it reloads").toBeUndefined();
				await tick();
				expect(listMock).toHaveBeenCalledTimes(2);
				expect(contents(thread)).toEqual(["second", "first"]);
			},
			{ open: false },
		));

	it("closes when the Post shown changes, and stays closed on a return", () =>
		withThread(async ({ thread, select }) => {
			await tick();
			select(2);
			expect(isOpen(thread)).toBe(false);
			select(1);
			await tick();
			expect(isOpen(thread)).toBe(false);
			expect(listMock).toHaveBeenCalledTimes(1);
		}));
});

describe("createCommentThread — the Subscription (#120, ADR-0028)", () => {
	it("an open holds the parent's Channel; a close releases it", () =>
		withThread(
			async ({ thread, mem }) => {
				await tick();
				expect(held(mem)).toEqual([]);
				thread.setOpen(true);
				expect(held(mem)).toEqual([Channel.postComment(1)]);
				thread.setOpen(false);
				expect(held(mem)).toEqual([]);
			},
			{ open: false },
		));

	it("a change of the parent shown releases the Channel", () =>
		withThread(async ({ thread, mem, select }) => {
			await tick();
			expect(held(mem)).toEqual([Channel.postComment(1)]);
			select(2);
			expect(isOpen(thread)).toBe(false);
			expect(held(mem)).toEqual([]);
			thread.setOpen(true);
			expect(held(mem)).toEqual([Channel.postComment(2)]);
		}));

	it("with no Feed, the thread still loads and adds a Comment (the anonymous landing)", () =>
		withThread(
			async ({ thread }) => {
				await tick();
				expect(contents(thread)).toEqual(["second", "first"]);
				await thread.add("hello");
				expect(contents(thread)).toEqual(["hello", "second", "first"]);
			},
			{ feed: false },
		));
});

describe("createCommentThread — the thread read", () => {
	it("loads the shown Post's thread, and re-keys with the selection", () =>
		withThread(async ({ thread, select }) => {
			expect(rows(thread)).toBeUndefined();
			await tick();
			expect(contents(thread)).toEqual(["second", "first"]);

			// The selection and the open are two events, each with its own flush.
			select(2);
			flush();
			thread.setOpen(true);
			expect(rows(thread), "no previous Post's thread while loading").toBeUndefined();
			await tick();
			expect(contents(thread)).toEqual(["other post"]);
		}));

	it("has no thread while no Post is selected", () =>
		withThread(async ({ thread, select }) => {
			select(undefined);
			await tick();
			expect(rows(thread)).toBeUndefined();
		}));

	it("keeps each row on a reload: rows reconcile by id, never recreate", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const [second, first] = thread.comments()!;

			threads.get(1)![0].contentHtml = "second, edited elsewhere";
			reconnect(mem); // the resync call after a (re)connect
			await tick();

			expect(listMock).toHaveBeenCalledTimes(2);
			expect(rows(thread)![0]).toBe(second);
			expect(rows(thread)![1]).toBe(first);
			expect(second.contentHtml).toBe("second, edited elsewhere");
		}));

	it("shows an error when the thread fails to load", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			listMock.mockRejectedValueOnce(new Error("Network down"));
			reconnect(mem);
			await tick();
			expect(thread.error()).toBe("Could not load the Comments");
		}));
});

describe("createCommentThread — the live Events", () => {
	it("a Caption thread holds the Caption Comment Channel, and merges only its Events (#127)", () =>
		withThread(
			async ({ thread, mem }) => {
				await tick();
				expect(held(mem)).toEqual([Channel.captionComment(1)]);
				// Post 1 and Caption 1 share the id 1: a Post Comment Event is not this
				// thread's.
				mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "on the Post")) });
				mem.emit({ event_type: "post_comment_removal", payload: { id: 11, parent_id: 1 } });
				expect(contents(thread)).toEqual(["second", "first"]);

				mem.emit({ event_type: "caption_comment", payload: wire(comment(12, 1, "third")) });
				mem.emit({ event_type: "caption_comment_removal", payload: { id: 10, parent_id: 1 } });
				expect(contents(thread)).toEqual(["third", "second"]);
			},
			{ target: CAPTION_COMMENT_TARGET },
		));

	it("an upsert of a new Comment puts it on top; an upsert of a known one edits it in place", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const first = thread.comments()![1];

			mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
			mem.emit({
				event_type: "post_comment",
				payload: wire(comment(10, 1, "first, edited")),
			});

			expect(contents(thread)).toEqual(["third", "second", "first, edited"]);
			expect(rows(thread)![2]).toBe(first);
		}));

	it("a late push of an older Comment goes below a newer one", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const between = { ...comment(12, 1, "between"), ctime: "2026-10-10T12:00:10.5Z" };
			mem.emit({ event_type: "post_comment", payload: wire(comment(5, 1, "oldest")) });
			mem.emit({ event_type: "post_comment", payload: wire(between) });

			expect(contents(thread)).toEqual(["second", "between", "first", "oldest"]);
		}));

	it("places by time, not by string order: the wire trims trailing zeros", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			// "…:11.1Z" sorts before "…:11Z" as a string, but it is the later time.
			const later = { ...comment(12, 1, "a tenth later"), ctime: "2026-10-10T12:00:11.1Z" };
			mem.emit({ event_type: "post_comment", payload: wire(later) });

			expect(contents(thread)).toEqual(["a tenth later", "second", "first"]);
		}));

	it("breaks a time tie by id: the higher id goes first", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const tie = { ...comment(12, 1, "same time as second"), ctime: at(11) };
			mem.emit({ event_type: "post_comment", payload: wire(tie) });

			expect(contents(thread)).toEqual(["same time as second", "second", "first"]);
		}));

	it("an upsert with a time that does not parse throws, and leaves the thread unchanged", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const bad = { ...comment(12, 1, "bad time"), ctime: "not a time" };
			expect(() => mem.emit({ event_type: "post_comment", payload: wire(bad) })).toThrow(
				"Invalid Comment time: not a time",
			);
			expect(contents(thread)).toEqual(["second", "first"]);
		}));

	it("a removal drops the Comment by id", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			mem.emit({ event_type: "post_comment_removal", payload: { id: 10, parent_id: 1 } });
			expect(contents(thread)).toEqual(["second"]);
		}));

	it("deleted() names a Comment the shown thread dropped, and is false with no thread", () =>
		withThread(async ({ thread, mem }) => {
			expect(thread.deleted(10), "the thread still loads").toBe(false);
			await tick();
			expect(thread.deleted(10)).toBe(false);

			mem.emit({ event_type: "post_comment_removal", payload: { id: 10, parent_id: 1 } });
			flush();
			expect(thread.deleted(10)).toBe(true);

			thread.setOpen(false);
			flush();
			expect(thread.deleted(10), "no thread shows").toBe(false);
		}));

	it("ignores an upsert for another Post's thread", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			mem.emit({ event_type: "post_comment", payload: wire(comment(30, 2, "elsewhere")) });
			expect(contents(thread)).toEqual(["second", "first"]);
		}));

	it("a list that was read before a change landed is not applied: the thread reloads", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const stale = deferred<CommentView[]>();
			listMock.mockReturnValueOnce(stale.promise);
			reconnect(mem); // a reload starts...
			mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
			threads.get(1)!.unshift(comment(12, 1, "third"));
			stale.resolve([comment(11, 1, "second"), comment(10, 1, "first")]); // ...read before it
			await tick();

			expect(contents(thread)).toEqual(["third", "second", "first"]);
		}));
});

describe("createCommentThread — the hold during a press (#465)", () => {
	it("holds each change of the rows, and shows them at the release", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			thread.setHeld(true);
			mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
			mem.emit({ event_type: "post_comment", payload: wire(comment(13, 1, "fourth")) });
			mem.emit({ event_type: "post_comment_removal", payload: { id: 12, parent_id: 1 } });
			await thread.remove(11);
			await thread.update(10, "first, edited");
			expect(contents(thread)).toEqual(["second", "first"]);

			thread.setHeld(false);
			expect(contents(thread)).toEqual(["fourth", "first, edited"]);

			mem.emit({ event_type: "post_comment", payload: wire(comment(14, 1, "fifth")) });
			expect(contents(thread), "no hold after the release").toEqual([
				"fifth",
				"fourth",
				"first, edited",
			]);
		}));

	// The parent shown comes from the Post list. While that list refetches, Solid
	// keeps a change of the thread back until the list lands.
	it("holds a change that came before the press, and that a refetch kept back", async () => {
		const mem = createMemoryFeed();
		mem.setConnected(true);
		flush();
		const refetched = deferred<number>();
		const loadParent = vi
			.fn<() => Promise<number>>()
			.mockResolvedValueOnce(1)
			.mockReturnValueOnce(refetched.promise);
		const { thread, parentId, dispose } = createRoot((dispose) => {
			const parentId = createMemo(() => loadParent());
			const { thread, connectFeed } = createCommentThread({
				parentId,
				api,
				target: POST_COMMENT_TARGET,
			});
			connectFeed(mem.feed);
			return { thread, parentId, dispose };
		});
		await tick();
		thread.setOpen(true);
		flush();
		await tick();
		expect(contents(thread)).toEqual(["second", "first"]);

		void refresh(parentId);
		mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
		flush();
		thread.setHeld(true);
		refetched.resolve(1);
		await tick();
		expect(contents(thread)).toEqual(["second", "first"]);

		thread.setHeld(false);
		expect(contents(thread)).toEqual(["third", "second", "first"]);
		dispose();
	});

	it("holds a reload", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			thread.setHeld(true);
			threads.get(1)!.unshift(comment(12, 1, "third"));
			reconnect(mem);
			await tick();
			expect(contents(thread)).toEqual(["second", "first"]);

			thread.setHeld(false);
			expect(contents(thread)).toEqual(["third", "second", "first"]);
		}));

	it("a held change does not reach the thread of another Post", () =>
		withThread(async ({ thread, mem, select }) => {
			await tick();
			thread.setHeld(true);
			reconnect(mem);
			await tick(); // the reload of Post 1 is held...
			mem.emit({ event_type: "post_comment", payload: wire(comment(12, 1, "third")) });
			select(2); // ...and Post 2 shows before the release
			flush();
			thread.setOpen(true);
			flush();
			thread.setHeld(false);
			await tick();
			expect(contents(thread)).toEqual(["other post"]);
		}));
});

describe("createCommentThread — the writes", () => {
	it("add() posts to the Post shown and shows the new Comment at once", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			await thread.add("hello");
			expect(addMock).toHaveBeenCalledWith(1, "hello");
			expect(contents(thread)).toEqual(["hello", "second", "first"]);

			// The back-end's push of the same Comment does not add it twice.
			mem.emit({ event_type: "post_comment", payload: wire(comment(100, 1, "hello")) });
			expect(contents(thread)).toEqual(["hello", "second", "first"]);
		}));

	it("update() shows the edited content at once", () =>
		withThread(async ({ thread }) => {
			await tick();
			await thread.update(11, "second, edited");
			expect(updateMock).toHaveBeenCalledWith(11, "second, edited");
			expect(contents(thread)).toEqual(["second, edited", "first"]);
		}));

	it("remove() drops the Comment at once", () =>
		withThread(async ({ thread }) => {
			await tick();
			await thread.remove(10);
			expect(removeMock).toHaveBeenCalledWith(10);
			expect(contents(thread)).toEqual(["second"]);
		}));

	it("a late edit response does not bring back a Comment that a push removed", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const answer = deferred<CommentView>();
			updateMock.mockReturnValueOnce(answer.promise);
			const updated = thread.update(10, "first, edited");

			// Another tab deletes it before the edit's response arrives.
			mem.emit({ event_type: "post_comment_removal", payload: { id: 10, parent_id: 1 } });
			answer.resolve(comment(10, 1, "first, edited"));
			await updated;
			expect(contents(thread)).toEqual(["second"]);
		}));

	it("a late edit response does not overwrite a newer edit", () =>
		withThread(async ({ thread, mem }) => {
			await tick();
			const answer = deferred<CommentView>();
			updateMock.mockReturnValueOnce(answer.promise);
			const updated = thread.update(11, "older");

			mem.emit({
				event_type: "post_comment",
				payload: wire({ ...comment(11, 1, "newer"), mtime: at(50) }),
			});
			answer.resolve({ ...comment(11, 1, "older"), mtime: at(40) });
			await updated;
			expect(contents(thread)).toEqual(["newer", "first"]);
		}));

	it("a failed write rejects and leaves the thread unchanged", () =>
		withThread(async ({ thread }) => {
			await tick();
			addMock.mockRejectedValueOnce(new Error("Network down"));
			await expect(thread.add("hello")).rejects.toThrow("Network down");
			expect(contents(thread)).toEqual(["second", "first"]);
		}));
});
