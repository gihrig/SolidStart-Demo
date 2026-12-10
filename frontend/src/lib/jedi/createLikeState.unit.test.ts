import { describe, it, expect, vi, beforeEach } from "vite-plus/test";
import { createComponent, createRoot, createSignal, flush, Loading } from "solid-js";
import type { JSX } from "@solidjs/web";
import { render, screen } from "@solidjs/testing-library";
import { Channel } from "~/lib/channel";
import { createMemoryFeed, type MemoryFeed } from "~/lib/feed.memory";
import type { WsEvent } from "~/types/backend";
import type { Like } from "~/types/jedi";
import { createLikeState, type LikeState } from "./createLikeState";

// The Like state of one Like target kind (#123): a Post or a Caption. This seam
// test drives the factory with a selected id, the memory Feed (ADR-0028), and a
// stateful fake back-end; `createJediPage.unit.test.ts` covers the view-model's
// wiring around it.

const like = (id: number, likeCount: number, liked: boolean): Like => ({ id, likeCount, liked });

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

const pokeOn = (channel: Channel): WsEvent => ({ event_type: "poke", ...channel });

// A stateful fake back-end: target N has N * 10 Likes from other Users, plus 1
// while the User likes it. A toggle writes the wanted state, so a later read
// sees it (the factory rereads after a send).
const getLikeMock = vi.fn<(id: number) => Promise<Like>>();
const toggleLikeMock = vi.fn<(id: number, liked: boolean) => Promise<Like>>();
beforeEach(() => {
  const userLikes = new Set<number>();
  const likeOf = (id: number) => like(id, id * 10 + (userLikes.has(id) ? 1 : 0), userLikes.has(id));
  getLikeMock.mockReset();
  getLikeMock.mockImplementation((id) => Promise.resolve(likeOf(id)));
  toggleLikeMock.mockReset();
  toggleLikeMock.mockImplementation((id, liked) => {
    if (liked) userLikes.add(id);
    else userLikes.delete(id);
    return Promise.resolve(likeOf(id));
  });
});

interface Harness {
  state: LikeState;
  select: (id: number | undefined) => void;
  /** The memory Feed the Like state holds its Subscription on (ADR-0028). */
  mem: MemoryFeed;
  /** End the login scope: it releases the Subscription, as a logout does. */
  logout: () => void;
}

// The wire connects before the Like state is made, so the first connect calls
// no resync. The login runs `connectFeed` in its own root, so `logout` can end
// it alone. With `feed: false`, no `connectFeed` runs: the anonymous landing
// page. The state is made under an owner, as in a component; the test drives
// it from outside, as event handlers do.
async function withLikeState(
  run: (h: Harness) => Promise<void>,
  { feed = true }: { feed?: boolean } = {},
) {
  const mem = createMemoryFeed();
  mem.setConnected(true);
  flush();
  const [selectedId, select] = createSignal<number | undefined>(1);
  const { state, connectFeed, dispose } = createRoot((dispose) => ({
    ...createLikeState({
      selectedId,
      channel: Channel.postLike,
      getLike: getLikeMock,
      toggleLike: toggleLikeMock,
    }),
    dispose,
  }));
  const logout = feed
    ? createRoot((end) => {
        connectFeed(mem.feed);
        flush();
        return end;
      })
    : () => {};
  flush();
  await tick();
  flush();
  await tick();
  flush();
  try {
    await run({ state, select, mem, logout });
    flush();
  } finally {
    logout();
    flush();
    dispose();
  }
}

describe("createLikeState — the server read", () => {
  it("has no like state and reads nothing while no live session is connected", () =>
    withLikeState(
      async ({ state }) => {
        expect(state.like()).toBeUndefined();
        expect(getLikeMock).not.toHaveBeenCalled();
      },
      { feed: false },
    ));

  it("loads the selected target's like state, and re-keys with the selection", () =>
    withLikeState(async ({ state, select }) => {
      expect(state.like()).toEqual(like(1, 10, false));

      select(2);
      await tick();
      await tick();
      expect(state.like()).toEqual(like(2, 20, false));
    }));

  it("a poke rereads the selected target, so another User's Like shows", () =>
    withLikeState(async ({ state, mem }) => {
      getLikeMock.mockResolvedValue(like(1, 11, false));
      mem.emit(pokeOn(Channel.postLike(1)));
      await tick();
      await tick();
      expect(state.like()).toEqual(like(1, 11, false));
    }));

  it("has no like state when no target is selected", () =>
    withLikeState(async ({ state, select }) => {
      select(undefined);
      await tick();
      expect(state.like()).toBeUndefined();
    }));
});

describe("createLikeState — the Subscription", () => {
  it("holds the Channel of the selected target, and moves the Subscription with the selection", () =>
    withLikeState(async ({ select, mem }) => {
      expect(mem.held()).toEqual([Channel.postLike(1)]);

      select(2);
      await tick();
      expect(mem.held()).toEqual([Channel.postLike(2)]);

      select(undefined);
      await tick();
      expect(mem.held()).toEqual([]);
    }));

  it("releases the Channel at logout", () =>
    withLikeState(async ({ state, mem, logout }) => {
      logout();
      flush();
      expect(mem.held()).toEqual([]);
      expect(state.like()).toBeUndefined();
    }));

  it("rereads the like state after the wire drops and connects again", () =>
    withLikeState(async ({ state, mem }) => {
      getLikeMock.mockResolvedValue(like(1, 12, false)); // Likes made while down
      // A drop and a reconnect are two events, each with its own flush.
      mem.setConnected(false);
      flush();
      mem.setConnected(true);
      await tick();
      await tick();
      expect(mem.held()).toEqual([Channel.postLike(1)]);
      expect(state.like()).toEqual(like(1, 12, false));
    }));

  it("does not reread on a poke of another target's Channel", () =>
    withLikeState(async ({ mem }) => {
      const reads = getLikeMock.mock.calls.length;
      mem.emit(pokeOn(Channel.postLike(2)));
      mem.emit(pokeOn(Channel.captionLike(1)));
      await tick();
      expect(getLikeMock.mock.calls.length).toBe(reads);
    }));
});

describe("createLikeState — toggle", () => {
  it("sets the like to the opposite state, then back", () =>
    withLikeState(async ({ state }) => {
      await state.toggle();
      expect(toggleLikeMock).toHaveBeenLastCalledWith(1, true);
      expect(state.like()).toEqual(like(1, 11, true));

      await state.toggle();
      expect(toggleLikeMock).toHaveBeenLastCalledWith(1, false);
      expect(state.like()).toEqual(like(1, 10, false));
    }));

  it("does nothing without a like state", () =>
    withLikeState(
      async ({ state }) => {
        await state.toggle();
        expect(toggleLikeMock).not.toHaveBeenCalled();
      },
      { feed: false },
    ));

  it("shows the Like at once, before the back-end answers", () =>
    withLikeState(async ({ state }) => {
      const answer = deferred<Like>();
      toggleLikeMock.mockReturnValueOnce(answer.promise);

      const done = state.toggle();
      flush();
      expect(state.like()).toEqual(like(1, 11, true));

      answer.resolve(like(1, 11, true));
      await done;
    }));

  it("rolls the Like back and rejects when the back-end fails", () =>
    withLikeState(async ({ state }) => {
      toggleLikeMock.mockRejectedValueOnce(new Error("Network down"));

      await expect(state.toggle()).rejects.toThrow("Network down");
      await tick();
      expect(state.like()).toEqual(like(1, 10, false));
    }));

  it("ignores an older read that lands after the toggle (the race)", () =>
    withLikeState(async ({ state, mem }) => {
      const olderRead = deferred<Like>();
      getLikeMock.mockReturnValueOnce(olderRead.promise);
      mem.emit(pokeOn(Channel.postLike(1)));
      await tick();

      await state.toggle();
      olderRead.resolve(like(1, 10, false)); // read before our Like committed
      await tick();
      await tick();
      expect(state.like()).toEqual(like(1, 11, true));
    }));

  // The answer of a send shows until its reread lands. It belongs to its own
  // target: a move to another target shows that target's read at once.
  it("shows another target's like state while a send's reread is in flight (#362 review)", () =>
    withLikeState(async ({ state, select }) => {
      const reread = deferred<Like>();
      getLikeMock.mockReturnValueOnce(reread.promise); // the reread of target 1
      const liking = state.toggle();
      await tick();
      await tick();
      flush();
      expect(state.like()).toEqual(like(1, 11, true));

      select(2);
      await tick();
      await tick();
      flush();
      expect(state.like(), "target 2's read, not target 1's answer").toEqual(like(2, 20, false));

      reread.resolve(like(1, 11, true));
      await liking;
    }));

  it("keeps fast clicks: the last wanted state wins, sent in order", () =>
    withLikeState(async ({ state }) => {
      const first = deferred<Like>();
      toggleLikeMock.mockReturnValueOnce(first.promise);

      // Each click is its own event, with its own flush.
      const likeIt = state.toggle();
      flush();
      const unlikeIt = state.toggle(); // while the like is in flight
      flush();
      expect(state.like()).toEqual(like(1, 10, false));

      first.resolve(like(1, 11, true));
      await Promise.all([likeIt, unlikeIt]);
      await tick();
      expect(toggleLikeMock.mock.calls).toEqual([
        [1, true],
        [1, false],
      ]);
      expect(state.like()).toEqual(like(1, 10, false));
    }));

  it("keeps each target's last wanted state when the selection moves mid-toggle", () =>
    withLikeState(async ({ state, select }) => {
      const first = deferred<Like>();
      toggleLikeMock.mockReturnValueOnce(first.promise);

      const t1Like = state.toggle();
      flush();
      const t1Unlike = state.toggle();
      select(2);
      await tick();
      await tick();
      const t2Like = state.toggle();
      flush();
      expect(state.like()).toEqual(like(2, 21, true));

      first.resolve(like(1, 11, true));
      await Promise.all([t1Like, t1Unlike, t2Like]);
      expect(toggleLikeMock.mock.calls).toEqual([
        [1, true],
        [1, false],
        [2, true],
      ]);
    }));

  it("drops a queued Like when the live session ends, so it is never sent", () =>
    withLikeState(async ({ state, logout }) => {
      const first = deferred<Like>();
      toggleLikeMock.mockReturnValueOnce(first.promise);

      const done = state.toggle(); // like, in flight
      flush();
      void state.toggle(); // unlike, queued
      logout();

      first.resolve(like(1, 11, true));
      await done;
      expect(toggleLikeMock.mock.calls).toEqual([[1, true]]);
      expect(state.like()).toBeUndefined();
    }));
});

describe("createLikeState — under the route's <Loading>", () => {
  it("does not suspend while the first like state loads after login", async () => {
    // The Jedi route renders under the app's <Loading>. A suspending read here
    // would swap the whole route for the fallback at login, like a page reload.
    const mem = createMemoryFeed();
    mem.setConnected(true);
    flush();
    let connectFeed!: (feed: typeof mem.feed) => void;
    const answer = deferred<Like>();
    getLikeMock.mockReturnValueOnce(answer.promise);
    render(() =>
      createComponent(Loading, {
        fallback: "Loading",
        get children() {
          const likeState = createLikeState({
            selectedId: () => 1,
            channel: Channel.postLike,
            getLike: getLikeMock,
            toggleLike: toggleLikeMock,
          });
          connectFeed = likeState.connectFeed;
          // A function child renders as reactive text.
          return (() =>
            String(likeState.state.like()?.likeCount ?? "none")) as unknown as JSX.Element;
        },
      }),
    );
    expect(screen.getByText("none")).toBeInTheDocument();

    createRoot(() => connectFeed(mem.feed));
    flush();
    await tick();
    expect(screen.queryByText("Loading")).toBeNull();

    answer.resolve(like(1, 10, false));
    expect(await screen.findByText("10")).toBeInTheDocument();
  });
});
