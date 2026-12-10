import { describe, it, expect, expectTypeOf, vi, beforeEach } from "vite-plus/test";
import { createComponent, createRoot, flush, getOwner, Loading, runWithOwner } from "solid-js";
import type { JSX } from "@solidjs/web";
import { render, screen } from "@solidjs/testing-library";
import { Channel } from "~/lib/channel";
import { createMemoryFeed } from "~/lib/feed.memory";
import { createDraftGuard, type DraftGuard } from "~/lib/createDraftGuard";
import { trustedUrl } from "~/lib/sanitizeUrl";
import type { JediApi } from "./jedi-api";
import type {
  AuthorRef,
  CaptionView,
  JediCategory,
  CommentView,
  Like,
  PostView,
} from "~/types/jedi";
import type { WsEvent } from "~/types/backend";
import data from "./data.json";
import { createJediPage, type JediPage } from "./createJediPage";

// The view-model takes its `JediApi` by injection (#119 rider, arch-review C2),
// so this seam test hands it a synthetic in-memory `JediApi` in the contract
// shape — no back-end client mock and no wire rows. `jedi-api.unit.test.ts`
// owns the wire→contract mapping.
const CATEGORIES: JediCategory[] = [
  { id: 1, name: "Landscape", icon: "landscape" },
  { id: 2, name: "People", icon: "portrait" },
  { id: 3, name: "Animals", icon: "dog" },
  { id: 4, name: "Abstract", icon: "collage" },
  { id: 5, name: "Black & White", icon: "180-degrees" },
  { id: 6, name: "Cute", icon: "fire-heart" },
];
const CAT = { 1: CATEGORIES[0], 3: CATEGORIES[2], 6: CATEGORIES[5] };

const author = (id: number, name: string): AuthorRef => ({
  id,
  name,
  avatarUrl: trustedUrl(`https://example.test/${name}.png`),
});
const post = (
  id: number,
  title: string,
  by: AuthorRef,
  categories: JediCategory[],
  likeCount: number,
): PostView => ({
  id,
  author: by,
  title,
  imageSrc: trustedUrl(`https://example.test/${id}.jpg`),
  imageAlt: title,
  photographer: "Photographer",
  photographerUrl: trustedUrl("https://example.test/photographer"),
  sourceUrl: trustedUrl("https://example.test/source"),
  categories,
  likeCount,
  commentCount: 0,
});

// The Posts as the back-end ranks them (#117 — the front-end never re-ranks).
// Order [1, 3, 2, 4] mirrors data.json's like counts; categories match the
// fixture (post 1/3 -> Animals+Cute, post 2/4 -> Landscape).
const LISA = author(1, "Lisa");
const HOMER = author(2, "Homer");
const RANKED_POSTS = [
  post(1, "Little Jedi", LISA, [CAT[3], CAT[6]], 5),
  post(3, "Camouflage", LISA, [CAT[3], CAT[6]], 5),
  post(2, "Brilliant tree", HOMER, [CAT[1]], 4),
  post(4, "Serene Beach", HOMER, [CAT[1]], 3),
];

// Captions built from the fixture and pre-ranked as the back-end ranks them:
// like count desc, then id asc (#118).
const users = new Map(data.users.map((u) => [u.id, u]));
const captionsFor = (postId: number): CaptionView[] =>
  data.captions
    .filter((c) => c.post_id === postId)
    .sort((a, b) => b.likeCount - a.likeCount || a.id - b.id)
    .map((c) => ({
      id: c.id,
      postId: c.post_id,
      author: author(c.owner_id, users.get(c.owner_id)!.name),
      text: c.text,
      likeCount: c.likeCount,
      commentCount: 0,
    }));

const postListMock = vi.fn<JediApi["posts"]["list"]>();
const postGetLikeMock = vi.fn<JediApi["posts"]["getLike"]>();
const postToggleLikeMock = vi.fn<JediApi["posts"]["toggleLike"]>();
const postUpdateMock = vi.fn<JediApi["posts"]["update"]>();
const postRemoveMock = vi.fn<JediApi["posts"]["remove"]>();
const captionListForPostMock = vi.fn<JediApi["captions"]["listForPost"]>();
const captionGetLikeMock = vi.fn<JediApi["captions"]["getLike"]>();
const captionToggleLikeMock = vi.fn<JediApi["captions"]["toggleLike"]>();
const captionUpdateMock = vi.fn<JediApi["captions"]["update"]>();
const captionRemoveMock = vi.fn<JediApi["captions"]["remove"]>();
const commentListForPostMock = vi.fn<JediApi["comments"]["list"]>();
const captionCommentListMock = vi.fn<JediApi["captionComments"]["list"]>();
const api: JediApi = {
  categories: { list: () => Promise.resolve(CATEGORIES) },
  posts: {
    list: postListMock,
    create: () => Promise.reject(new Error("not used by the view-model")),
    getLike: postGetLikeMock,
    toggleLike: postToggleLikeMock,
    update: postUpdateMock,
    remove: postRemoveMock,
  },
  captions: {
    listForPost: captionListForPostMock,
    add: () => Promise.reject(new Error("not used by the view-model")),
    getLike: captionGetLikeMock,
    toggleLike: captionToggleLikeMock,
    update: captionUpdateMock,
    remove: captionRemoveMock,
  },
  comments: {
    list: commentListForPostMock,
    add: () => Promise.reject(new Error("not used here")),
    update: () => Promise.reject(new Error("not used here")),
    remove: () => Promise.reject(new Error("not used here")),
    source: () => Promise.reject(new Error("not used here")),
  },
  captionComments: {
    list: captionCommentListMock,
    add: () => Promise.reject(new Error("not used here")),
    update: () => Promise.reject(new Error("not used here")),
    remove: () => Promise.reject(new Error("not used here")),
    source: () => Promise.reject(new Error("not used here")),
  },
  hero: {
    get: () =>
      Promise.resolve({
        title: "Awesome Photos & Captions",
        subtitle: "Share your favorite Photos from Flickr and add a great caption",
        ctaText: "Get Started",
        backgroundImage: trustedUrl("https://example.test/hero.jpg"),
      }),
  },
  profile: { get: () => Promise.resolve(LISA) },
};

beforeEach(() => {
  postListMock.mockReset();
  postListMock.mockResolvedValue(RANKED_POSTS);
  // A stateful fake back-end for the User's Likes: Post N has N * 10 Likes
  // from other Users, plus 1 while the User likes it. A toggle writes the
  // wanted state, so a later read sees it (the view-model rereads after one).
  const userLikes = new Set<number>();
  const likeOf = (postId: number) => {
    const liked = userLikes.has(postId);
    return { id: postId, likeCount: postId * 10 + (liked ? 1 : 0), liked };
  };
  postGetLikeMock.mockReset();
  postGetLikeMock.mockImplementation((postId: number) => Promise.resolve(likeOf(postId)));
  postToggleLikeMock.mockReset();
  postToggleLikeMock.mockImplementation((postId: number, liked: boolean) => {
    if (liked) userLikes.add(postId);
    else userLikes.delete(postId);
    return Promise.resolve(likeOf(postId));
  });
  // The same fake for the User's Caption Likes: Caption N has N * 100 Likes
  // from other Users, plus 1 while the User likes it.
  const userCaptionLikes = new Set<number>();
  const captionLikeOf = (id: number) => {
    const liked = userCaptionLikes.has(id);
    return { id, likeCount: id * 100 + (liked ? 1 : 0), liked };
  };
  captionGetLikeMock.mockReset();
  captionGetLikeMock.mockImplementation((id: number) => Promise.resolve(captionLikeOf(id)));
  captionToggleLikeMock.mockReset();
  captionToggleLikeMock.mockImplementation((id: number, liked: boolean) => {
    if (liked) userCaptionLikes.add(id);
    else userCaptionLikes.delete(id);
    return Promise.resolve(captionLikeOf(id));
  });
  postUpdateMock.mockReset();
  postUpdateMock.mockImplementation((id: number) =>
    Promise.resolve(RANKED_POSTS.find((p) => p.id === id)!),
  );
  captionUpdateMock.mockReset();
  captionUpdateMock.mockImplementation((id: number) =>
    Promise.resolve(captionsFor(1).find((c) => c.id === id)!),
  );
  postRemoveMock.mockReset();
  postRemoveMock.mockResolvedValue(undefined);
  captionRemoveMock.mockReset();
  captionRemoveMock.mockResolvedValue(undefined);
  captionListForPostMock.mockReset();
  captionListForPostMock.mockImplementation((postId: number) =>
    Promise.resolve(captionsFor(postId)),
  );
  // Post N's thread holds one Comment, id N * 1000.
  commentListForPostMock.mockReset();
  commentListForPostMock.mockImplementation((postId: number) =>
    Promise.resolve([commentOn(postId, postId * 1000)]),
  );
  // Caption N's thread holds one Comment, id N * 100.
  captionCommentListMock.mockReset();
  captionCommentListMock.mockImplementation((captionId: number) =>
    Promise.resolve([commentOn(captionId, captionId * 100)]),
  );
});

const commentOn = (postId: number, id: number): CommentView => ({
  id,
  parentId: postId,
  author: author(1, "Lisa"),
  contentHtml: `<p>comment ${id}</p>`,
  ctime: "2026-10-10T12:00:00Z",
  mtime: "2026-10-10T12:00:00Z",
});

// The resources back onto pre-resolved promises; two macrotask ticks drain the
// microtask queue including the selectedPost -> captions chain. Every assertion
// goes through the accessors the route consumes — the module's real interface.
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

// The real Feed core over the in-memory wire (ADR-0028). It connects first
// unless the test drives the connect itself.
function memoryFeed(connected = true) {
  const mem = createMemoryFeed();
  mem.setConnected(connected);
  return mem;
}

// A poke Event as the server pushes it on `channel`.
const pokeOn = (channel: Channel): WsEvent => ({ event_type: "poke", ...channel });

// The view-model is made under an owner, as in a component, and the test drives
// it from outside, as event handlers do. A read sees a write only after the
// flush, as the view does on its next update. So each call through the wrapper
// flushes first: a test reads as the view would. A nested object with methods
// (a thread) is wrapped too; a plain data object (a Draft scope) is returned as
// it is, so its identity holds.
const hasMethods = (value: object) =>
  Object.values(value).some((member) => typeof member === "function");
function flushing<T extends object>(target: T): T {
  return new Proxy(target, {
    get(obj, key, receiver) {
      const value: unknown = Reflect.get(obj, key, receiver);
      if (typeof value === "function") {
        return (...args: unknown[]) => {
          flush();
          return (value as (...a: unknown[]) => unknown).apply(obj, args);
        };
      }
      if (value !== null && typeof value === "object" && hasMethods(value)) {
        return flushing(value);
      }
      return value;
    },
  });
}

async function withAnonymousJedi(run: (jedi: JediPage) => void | Promise<void>) {
  let dispose!: () => void;
  const jedi = createRoot((d) => {
    dispose = d;
    return flushing(createJediPage({ api }));
  });
  try {
    await tick();
    await tick();
    await run(jedi);
  } finally {
    dispose();
  }
}

describe("createJediPage — the route's view-model seam", () => {
  it("ranks the visible posts with the top photo first under the default 'All' row", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedCategory()).toBe(0);
      expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3, 2, 4]);
      expect(jedi.visiblePosts()?.[0].title).toBe("Little Jedi");
    }));

  it("lists every category for the sidebar, behind an 'All' filter row (#33-b)", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.categories()?.map((c) => c.name)).toEqual([
        "All",
        "Landscape",
        "People",
        "Animals",
        "Abstract",
        "Black & White",
        "Cute",
      ]);
    }));

  it("owns the selectedCategory selection state (defaults to 0 — the 'All' row)", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedCategory()).toBe(0);
      jedi.setSelectedCategory(2);
      expect(jedi.selectedCategory()).toBe(2);
    }));

  it("exposes none of the selection's members that only the view-model uses (#271)", () =>
    withAnonymousJedi((jedi) => {
      expectTypeOf<JediPage>().not.toHaveProperty("threadOpenOn");
      expectTypeOf<JediPage>().not.toHaveProperty("checkPosts");
      expectTypeOf<JediPage>().not.toHaveProperty("refetchCaptions");
      for (const internal of ["threadOpenOn", "checkPosts", "refetchCaptions"]) {
        expect(jedi, internal).not.toHaveProperty(internal);
      }
      expect(jedi.selectedPost()?.id, "a selection member reaches the route").toBe(1);
    }));

  it("exposes the externalized hero content", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.hero()?.title).toBe("Awesome Photos & Captions");
      expect(jedi.hero()?.ctaText).toBe("Get Started");
    }));
});

describe("createJediPage — visiblePosts, the category filter (#33-b)", () => {
  it("shows every post under the default 'All' row", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedCategory()).toBe(0);
      expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3, 2, 4]);
    }));

  it("filters posts to the selected category", () =>
    withAnonymousJedi((jedi) => {
      jedi.setSelectedCategory(1); // Landscape — "Brilliant tree" (2), "Serene Beach" (4)
      expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([2, 4]);
      jedi.setSelectedCategory(3); // Animals — "Little Jedi" (1), "Camouflage" (3)
      expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3]);
    }));

  it("shows no posts for a category nothing is tagged with", () =>
    withAnonymousJedi((jedi) => {
      jedi.setSelectedCategory(2); // People — no posts
      expect(jedi.visiblePosts()).toEqual([]);
    }));

  it("keeps visiblePosts ranked by likes", () =>
    withAnonymousJedi((jedi) => {
      const likes = jedi.visiblePosts()!.map((p) => p.likeCount);
      expect(likes).toEqual([...likes].sort((a, b) => b - a));
    }));

  it("moves selectedPost to the first visible post when the filter hides it", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedPost()?.id).toBe(1); // top-ranked default
      jedi.setSelectedCategory(1); // Landscape hides post 1
      expect(jedi.selectedPost()?.id).toBe(2);
    }));
});

describe("createJediPage — the empty-category state", () => {
  it("has no empty-category label under the default 'All' row", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.emptyCategoryLabel()).toBeUndefined();
    }));

  it("has no empty-category label for a category that has posts", () =>
    withAnonymousJedi((jedi) => {
      jedi.setSelectedCategory(3); // Animals — post 1
      expect(jedi.emptyCategoryLabel()).toBeUndefined();
    }));

  it("exposes the category name when the filter matches no posts", () =>
    withAnonymousJedi((jedi) => {
      jedi.setSelectedCategory(2); // People — no posts
      expect(jedi.emptyCategoryLabel()).toBe("People");
    }));
});

describe("createJediPage — the Captions of the Post shown", () => {
  it("empties visibleCaptions when the category leaves no photo selected", () =>
    withAnonymousJedi((jedi) => {
      jedi.setSelectedCategory(2); // People — no posts, no selected photo
      expect(jedi.selectedPost()).toBeUndefined();
      expect(jedi.visibleCaptions()).toEqual([]);
    }));

  it("re-keys the captions and Caption shown to the new Post shown", () =>
    withAnonymousJedi(async (jedi) => {
      expect(jedi.visibleCaptions()?.map((c) => c.likeCount)).toEqual([8, 5]);
      jedi.selectPost(2);
      await tick();
      await tick();
      const caps2 = jedi.visibleCaptions();
      expect(caps2?.every((c) => c.postId === 2)).toBe(true);
      expect(jedi.selectedCaption()).toBe(caps2?.[0]);
    }));
});

describe("createJediPage — the realtime posts poke (#117)", () => {
  it("keeps the page on screen while a poke refetches the Posts (no Loading fallback)", async () => {
    // A Post Like pokes `posts` (#122). The route renders under the app's
    // <Loading>, so a suspending read during the refetch would swap the whole
    // route for the fallback, which looks like a page reload.
    const mem = memoryFeed();
    render(() =>
      createComponent(Loading, {
        fallback: "Loading",
        get children() {
          const jedi = createJediPage({ api });
          jedi.connectFeed(mem.feed);
          // A function child renders as reactive text.
          return (() => jedi.selectedPost()?.title ?? "none") as unknown as JSX.Element;
        },
      }),
    );
    expect(await screen.findByText("Little Jedi")).toBeInTheDocument();

    let answer!: (posts: PostView[]) => void;
    postListMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mem.emit(pokeOn(Channel.posts));
    await tick();
    expect(screen.queryByText("Loading")).toBeNull();
    expect(screen.getByText("Little Jedi")).toBeInTheDocument();

    answer(RANKED_POSTS);
    await tick();
    expect(screen.getByText("Little Jedi")).toBeInTheDocument();
  });

  it("subscribes to the posts channel and refetches on a poke", async () => {
    const mem = memoryFeed();
    const { dispose } = createRoot((dispose) => {
      createJediPage({ api }).connectFeed(mem.feed);
      return { dispose };
    });
    await tick();
    await tick();

    // The view-model subscribes to the id-less `posts` Channel.
    expect(mem.held()).toContainEqual(Channel.posts);

    // A `posts` poke refetches the ranked list; the featured Post re-derives.
    const listCallsBefore = postListMock.mock.calls.length;
    mem.emit(pokeOn(Channel.posts));
    await tick();
    await tick();
    expect(postListMock.mock.calls.length).toBeGreaterThan(listCallsBefore);

    dispose();
  });

  it("connectFeed wires a feed after creation: a poke shows a new Post (#120)", async () => {
    // The route builds the view-model anonymously, then connects the socket's
    // Feed on login. A Post created elsewhere lands; its poke refetches the list.
    const mem = memoryFeed();
    const created = post(5, "New arrival", HOMER, [CAT[1]], 0);
    // The test runs outside the root's owner. Re-enter it, so its dispose also
    // ends the Feed wiring.
    const { jedi, owner, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      return { jedi: flushing(jedi), owner: getOwner(), dispose };
    });
    await tick();
    await tick();
    expect(mem.held()).toEqual([]);

    runWithOwner(owner, () => jedi.connectFeed(mem.feed));
    flush();
    expect(mem.held()).toContainEqual(Channel.posts);

    postListMock.mockResolvedValue([...RANKED_POSTS, created]);
    mem.emit(pokeOn(Channel.posts));
    await tick();
    await tick();
    expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3, 2, 4, 5]);

    dispose();
  });

  it("refetches the Posts when the socket (re)connects, so a missed poke is recovered (#120 review)", async () => {
    // A poke sent while the socket is down is lost. When the socket comes up, the
    // view-model reconciles by refetching, so a Post created meanwhile appears.
    const mem = memoryFeed(false);
    const created = post(5, "New arrival", HOMER, [CAT[1]], 0);
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();

    // The Post lands while the socket is down: its poke never arrives.
    postListMock.mockResolvedValue([...RANKED_POSTS, created]);
    mem.setConnected(true);
    await tick();
    await tick();
    expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3, 2, 4, 5]);

    dispose();
  });

  it("does not subscribe when no feed is connected (anonymous landing)", async () => {
    // No feed: the view-model still loads Posts, but wires no subscription.
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    expect(jedi.visiblePosts()?.map((p) => p.id)).toEqual([1, 3, 2, 4]);
    dispose();
  });
});

describe("createJediPage — the realtime post_caption poke (#121)", () => {
  const newCaption = (postId: number): CaptionView => ({
    id: 99,
    postId,
    author: HOMER,
    text: "A new contender",
    likeCount: 0,
    commentCount: 0,
  });

  it("subscribes to the shown Post's Caption Channel, and moves it with the selection", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    expect(mem.held()).toContainEqual(Channel.postCaption(1));

    jedi.selectPost(2);
    await tick();
    expect(mem.held()).not.toContainEqual(Channel.postCaption(1));
    expect(mem.held()).toContainEqual(Channel.postCaption(2));

    dispose();
  });

  it("a poke for the Post shown refetches its Captions, so a new one appears", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();

    captionListForPostMock.mockResolvedValue([...captionsFor(1), newCaption(1)]);
    mem.emit(pokeOn(Channel.postCaption(1)));
    await tick();
    await tick();
    expect(jedi.visibleCaptions()?.map((c) => c.id)).toContain(99);

    dispose();
  });

  it("ignores a poke for a Post that is not selected", async () => {
    const mem = memoryFeed();
    const { dispose } = createRoot((dispose) => {
      createJediPage({ api }).connectFeed(mem.feed);
      return { dispose };
    });
    await tick();
    await tick();

    const callsBefore = captionListForPostMock.mock.calls.length;
    mem.emit(pokeOn(Channel.postCaption(2)));
    await tick();
    await tick();
    expect(captionListForPostMock.mock.calls.length).toBe(callsBefore);

    dispose();
  });

  it("refetches the Captions when the socket (re)connects, so a missed poke is recovered", async () => {
    const mem = memoryFeed(false);
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();

    // The Caption lands while the socket is down: its poke never arrives.
    captionListForPostMock.mockResolvedValue([...captionsFor(1), newCaption(1)]);
    mem.setConnected(true);
    await tick();
    await tick();
    expect(jedi.visibleCaptions()?.map((c) => c.id)).toContain(99);

    dispose();
  });
});

describe("createJediPage — the shown Post's Comment thread (#124)", () => {
  const ids = (jedi: JediPage) => jedi.postComments.comments()?.map((c) => c.id);

  it("loads the shown Post's thread only while the panel is open, also on the anonymous landing", () =>
    withAnonymousJedi(async (jedi) => {
      expect(jedi.postComments.open()).toBe(false);
      expect(commentListForPostMock).not.toHaveBeenCalled();

      jedi.postComments.setOpen(true);
      await tick();
      expect(ids(jedi)).toEqual([1000]);

      // Another Post closes the panel; opening it there loads that thread.
      jedi.selectPost(2);
      expect(jedi.postComments.open()).toBe(false);
      jedi.postComments.setOpen(true);
      await tick();
      expect(ids(jedi)).toEqual([2000]);
    }));

  it("holds the thread's Subscription only while the panel is open", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    const commentChannels = () => mem.held().filter((c) => c.kind === "post_comment");
    expect(commentChannels()).toEqual([]);

    jedi.postComments.setOpen(true);
    await tick();
    expect(mem.held()).toContainEqual(Channel.postComment(1));

    // Another Post closes the panel, so its Subscription ends too.
    jedi.selectPost(2);
    await tick();
    expect(commentChannels()).toEqual([]);

    dispose();
  });

  it("a pushed Comment for the Post shown shows in its thread", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    jedi.postComments.setOpen(true);
    await tick();

    mem.emit({
      event_type: "post_comment",
      payload: {
        id: 1001,
        parent_id: 1,
        author: { id: 2, name: "Homer", avatar_url: null },
        content_html: "<p>live</p>",
        ctime: "2026-10-10T12:01:00Z",
        mtime: "2026-10-10T12:01:00Z",
      },
    });
    expect(ids(jedi), "the newer Comment goes on top").toEqual([1001, 1000]);

    dispose();
  });

  it("a posts poke neither reloads the thread nor recreates its rows", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    jedi.postComments.setOpen(true);
    await tick();
    const row = jedi.postComments.comments()![0];
    const loads = commentListForPostMock.mock.calls.length;

    // A Comment add pokes `posts`: the refetched list holds new Post objects.
    postListMock.mockResolvedValue(RANKED_POSTS.map((p) => ({ ...p })));
    mem.emit(pokeOn(Channel.posts));
    await tick();
    await tick();

    expect(commentListForPostMock.mock.calls.length).toBe(loads);
    expect(jedi.postComments.comments()![0]).toBe(row);
    expect(jedi.postComments.open(), "the panel stays open").toBe(true);

    dispose();
  });
});

describe("createJediPage — the shown Caption's Comment thread (#127)", () => {
  const ids = (jedi: JediPage) => jedi.captionComments.comments()?.map((c) => c.id);
  // A Like re-ranks Post 1's Captions: Caption 2 is now first.
  const reRankCaptions = () => {
    const [first, second] = captionsFor(1);
    captionListForPostMock.mockResolvedValue([{ ...second, likeCount: 9 }, first]);
  };

  it("loads the shown Caption's thread only while its panel is open, also on the anonymous landing", () =>
    withAnonymousJedi(async (jedi) => {
      expect(jedi.captionComments.open()).toBe(false);
      expect(captionCommentListMock).not.toHaveBeenCalled();

      jedi.captionComments.setOpen(true);
      await tick();
      expect(ids(jedi)).toEqual([100]);

      // A pick of another Caption closes the panel.
      jedi.selectCaption(2);
      expect(jedi.captionComments.open()).toBe(false);
    }));

  it("holds the caption_comment Subscription only while the panel is open", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    const threadChannels = () => mem.held().filter((c) => c.kind === "caption_comment");
    expect(threadChannels()).toEqual([]);

    jedi.captionComments.setOpen(true);
    await tick();
    expect(threadChannels()).toEqual([Channel.captionComment(1)]);

    jedi.captionComments.setOpen(false);
    await tick();
    expect(threadChannels()).toEqual([]);

    dispose();
  });

  it("an open panel holds the Caption shown across a re-rank; after a close, the line follows the ranking", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    expect(jedi.selectedCaption()?.id).toBe(1);
    jedi.captionComments.setOpen(true);

    reRankCaptions();
    mem.emit(pokeOn(Channel.postCaption(1)));
    await tick();
    await tick();
    expect(jedi.visibleCaptions()![0].id).toBe(2);
    expect(jedi.selectedCaption()?.id, "the Caption line stays").toBe(1);
    expect(jedi.captionComments.open(), "the panel stays open").toBe(true);

    jedi.captionComments.setOpen(false);
    expect(jedi.selectedCaption()?.id, "it follows the ranking again").toBe(2);

    dispose();
  });
});

describe("createJediPage — one Comments panel at a time (#210)", () => {
  it("an open of the Post thread closes an open Caption thread, and the reverse", () =>
    withAnonymousJedi(async (jedi) => {
      jedi.captionComments.setOpen(true);
      jedi.postComments.setOpen(true);
      expect(jedi.postComments.open()).toBe(true);
      expect(jedi.captionComments.open()).toBe(false);
      await tick();
      expect(jedi.postComments.comments()?.map((c) => c.id)).toEqual([1000]);

      jedi.captionComments.setOpen(true);
      expect(jedi.captionComments.open()).toBe(true);
      expect(jedi.postComments.open()).toBe(false);
    }));

  it("with a Draft in the open thread, an open of the other asks; Discard switches the panels", () =>
    withLive(async (jedi, guard) => {
      jedi.postComments.setOpen(true);
      guard.report(Symbol("post comment"), true, jedi.postComments.draftScope);

      jedi.captionComments.setOpen(true);
      expect(guard.pending()).toBe(true);
      guard.cancelMove();
      expect(jedi.postComments.open(), "Keep editing keeps the open thread").toBe(true);
      expect(jedi.captionComments.open()).toBe(false);
      expect(guard.hasDraftIn(jedi.postComments.draftScope), "and its Draft").toBe(true);

      jedi.captionComments.setOpen(true);
      guard.confirmMove();
      expect(jedi.postComments.open()).toBe(false);
      expect(jedi.captionComments.open()).toBe(true);
      expect(guard.hasDraft(), "Discard drops the thread's Drafts").toBe(false);
    }));

  it("an Add Caption Draft does not stop a switch: it is outside both thread scopes", () =>
    withLive(async (jedi, guard) => {
      guard.report(Symbol("add caption"), true, jedi.draftScopes.post);
      jedi.captionComments.setOpen(true);

      jedi.postComments.setOpen(true);
      expect(guard.pending()).toBe(false);
      expect(jedi.postComments.open()).toBe(true);
      expect(jedi.captionComments.open()).toBe(false);
      expect(guard.hasDraft(), "the Add Caption Draft stays").toBe(true);
    }));

  it("while a form in the open thread writes, an open of the other does nothing and asks nothing", () =>
    withLive(async (jedi, guard) => {
      jedi.captionComments.setOpen(true);
      const form = Symbol("caption comment");
      guard.report(form, true, jedi.captionComments.draftScope);
      guard.reportBusy(form, true, jedi.captionComments.draftScope);

      jedi.postComments.setOpen(true);
      expect(guard.pending()).toBe(false);
      expect(jedi.captionComments.open()).toBe(true);
      expect(jedi.postComments.open()).toBe(false);
    }));

  it("after a switch away from the Caption thread, the Caption shown follows the ranking", () =>
    withLive(async (jedi, _guard, mem) => {
      const [winner, next] = captionsFor(1);
      jedi.captionComments.setOpen(true);
      captionListForPostMock.mockImplementation((postId: number) =>
        Promise.resolve(postId === 1 ? [next, winner] : captionsFor(postId)),
      );
      mem.emit(pokeOn(Channel.postCaption(1)));
      await settle();
      expect(jedi.selectedCaption()?.id, "the open thread holds the Caption").toBe(winner.id);

      jedi.postComments.setOpen(true);
      expect(jedi.selectedCaption()?.id, "the switch ends the Caption hold").toBe(next.id);

      // A re-rank back to the seeded order.
      captionListForPostMock.mockImplementation((postId: number) =>
        Promise.resolve(captionsFor(postId)),
      );
      mem.emit(pokeOn(Channel.postCaption(1)));
      await settle();
      expect(jedi.selectedCaption()?.id, "a re-rank after the switch").toBe(winner.id);
    }));

  it("after a re-rank, a switch between the panels keeps the Post shown (#271)", () =>
    withLive(async (jedi, _guard, mem) => {
      jedi.postComments.setOpen(true);
      const [first, second, ...rest] = RANKED_POSTS;
      postListMock.mockResolvedValue([second, first, ...rest]);
      mem.emit(pokeOn(Channel.posts));
      await settle();
      expect(jedi.visiblePosts()![0].id).toBe(3);
      expect(jedi.selectedPost()?.id, "the open panel keeps the Post shown").toBe(1);
      expect(jedi.postComments.open(), "and the panel stays open").toBe(true);

      jedi.captionComments.setOpen(true);
      expect(jedi.selectedPost()?.id, "a switch keeps it").toBe(1);
      expect(jedi.captionComments.open()).toBe(true);
      jedi.postComments.setOpen(true);
      expect(jedi.selectedPost()?.id, "and a switch back").toBe(1);
      expect(jedi.postComments.open()).toBe(true);

      jedi.postComments.setOpen(false);
      expect(jedi.selectedPost()?.id, "after the close, it follows the ranking").toBe(3);
    }));

  it("a Caption pick leaves an open Post panel open", () =>
    withLive(async (jedi) => {
      jedi.postComments.setOpen(true);
      jedi.selectCaption(captionsFor(1)[1].id);
      expect(jedi.selectedCaption()?.id).toBe(captionsFor(1)[1].id);
      expect(jedi.postComments.open()).toBe(true);
    }));
});

describe("createJediPage — the Draft guard (ADR-0030)", () => {
  // The view-model inside a guard that has a Draft, as a form would report.
  async function withDraft(run: (jedi: JediPage, guard: DraftGuard) => void | Promise<void>) {
    let dispose!: () => void;
    const { jedi, guard } = createRoot((d) => {
      dispose = d;
      const guard = createDraftGuard();
      return { jedi: flushing(createJediPage({ api, guard })), guard: flushing(guard) };
    });
    try {
      await tick();
      await tick();
      guard.report(Symbol("add caption"), true, jedi.draftScopes.post);
      await run(jedi, guard);
    } finally {
      dispose();
    }
  }

  it("a Top Photo click waits for the confirm, then moves", () =>
    withDraft((jedi, guard) => {
      jedi.selectPost(2);
      expect(jedi.selectedPost()?.id).toBe(1);
      expect(guard.pending()).toBe(true);

      guard.confirmMove();
      expect(jedi.selectedPost()?.id).toBe(2);
    }));

  it("guards closing the Comments panel, not opening it", () =>
    withDraft((jedi, guard) => {
      jedi.postComments.setOpen(true);
      expect(jedi.postComments.open()).toBe(true);
      guard.report(Symbol("comment"), true, jedi.postComments.draftScope);

      jedi.postComments.setOpen(false);
      expect(jedi.postComments.open()).toBe(true);
      guard.confirmMove();
      expect(jedi.postComments.open()).toBe(false);
    }));

  it("a panel close asks only about the panel's Drafts", () =>
    withDraft((jedi, guard) => {
      // `withDraft`'s Draft sits outside the panel, as an Add Caption Draft does.
      jedi.postComments.setOpen(true);
      jedi.postComments.setOpen(false);
      expect(guard.pending()).toBe(false);
      expect(jedi.postComments.open()).toBe(false);

      jedi.postComments.setOpen(true);
      guard.report(Symbol("comment"), true, jedi.postComments.draftScope);
      jedi.postComments.setOpen(false);
      guard.confirmMove();
      expect(jedi.postComments.open()).toBe(false);
      expect(guard.hasDraft(), "Discard keeps the Draft outside the panel").toBe(true);
    }));

  it("keeps the shown Post while a Draft exists: a re-rank does not move the article", async () => {
    const mem = memoryFeed();
    const { guard, jedi, dispose } = createRoot((dispose) => {
      const guard = createDraftGuard();
      const jedi = createJediPage({ api, guard });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), guard: flushing(guard), dispose };
    });
    await tick();
    await tick();
    expect(jedi.selectedPost()?.id).toBe(1);
    const draft = Symbol("add caption");
    guard.report(draft, true, jedi.draftScopes.post);

    // A Like re-ranks the Posts: post 3 is now first.
    const [first, second, ...rest] = RANKED_POSTS;
    postListMock.mockResolvedValue([second, first, ...rest]);
    mem.emit(pokeOn(Channel.posts));
    await tick();
    await tick();
    expect(jedi.visiblePosts()![0].id).toBe(3);
    expect(jedi.selectedPost()?.id, "the article stays").toBe(1);

    guard.report(draft, false);
    expect(jedi.selectedPost()?.id, "it follows the ranking again").toBe(3);

    dispose();
  });
});

// The view-model with a live Feed, inside a real guard (#187).
async function withLive(
  run: (jedi: JediPage, guard: DraftGuard, mem: ReturnType<typeof memoryFeed>) => Promise<void>,
) {
  const mem = memoryFeed();
  const { jedi, guard, dispose } = createRoot((dispose) => {
    const guard = createDraftGuard();
    const jedi = createJediPage({ api, guard });
    jedi.connectFeed(mem.feed);
    return { jedi: flushing(jedi), guard: flushing(guard), dispose };
  });
  try {
    await tick();
    await tick();
    await run(jedi, guard, mem);
  } finally {
    dispose();
  }
}
const settle = async () => {
  await tick();
  await tick();
};

describe("createJediPage — a Post or Caption delete (#187)", () => {
  const POST_DELETED = "This Post was deleted. Your unsaved changes were discarded.";
  const CAPTION_DELETED = "This Caption was deleted. Your unsaved changes were discarded.";
  // The back-end after a delete: Post 1 is gone.
  const withoutPost1 = () => postListMock.mockResolvedValue(RANKED_POSTS.slice(1));
  // The back-end after a delete: the Caption `id` of Post 1 is gone.
  const withoutCaption = (id: number) =>
    captionListForPostMock.mockImplementation((postId: number) =>
      Promise.resolve(captionsFor(postId).filter((c) => c.id !== id)),
    );

  it("the Owner's Post delete releases every Draft, shows no notice, refetches and speaks", () =>
    withLive(async (jedi, guard, mem) => {
      guard.report(Symbol("add caption"), true, jedi.draftScopes.post);
      guard.report(Symbol("comment"), true, jedi.postComments.draftScope);
      expect(jedi.postOwner.removeDiscardsDraft()).toBe(true);
      let answer!: () => void;
      postRemoveMock.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
      withoutPost1();

      const deleted = jedi.postOwner.remove(1);
      expect(postRemoveMock).toHaveBeenCalledWith(1);
      expect(guard.hasDraft(), "released when the Owner confirms").toBe(false);
      // The poke can arrive before the delete result (ADR-0016).
      mem.emit(pokeOn(Channel.posts));
      await settle();
      answer();
      await deleted;
      await settle();

      expect(guard.notice()).toBeUndefined();
      expect(jedi.selectedPost()?.id, "the fallback picks what shows").toBe(3);
      expect(jedi.announcement()).toBe("Post deleted.");
    }));

  it("the Owner's Caption delete releases the Caption scope: its edit's and its panel's Drafts", () =>
    withLive(async (jedi, guard) => {
      const shown = jedi.selectedCaption()!.id;
      const outside = Symbol("add caption");
      guard.report(outside, true, jedi.draftScopes.post);
      expect(jedi.captionOwner.removeDiscardsDraft()).toBe(false);
      const comment = Symbol("caption comment");
      guard.report(comment, true, jedi.captionComments.draftScope);
      expect(jedi.captionOwner.removeDiscardsDraft()).toBe(true);
      const edit = Symbol("caption edit");
      guard.report(edit, true, jedi.draftScopes.caption);
      withoutCaption(shown);

      await jedi.captionOwner.remove(shown);
      await settle();

      expect(captionRemoveMock).toHaveBeenCalledWith(shown);
      expect(guard.hasDraftFor(comment), "the panel's Draft is released").toBe(false);
      expect(guard.hasDraftFor(edit), "and the Caption edit's (#271)").toBe(false);
      expect(guard.hasDraftFor(outside), "a Draft outside the Caption stays").toBe(true);
      expect(guard.notice()).toBeUndefined();
      expect(jedi.selectedCaption()?.id).not.toBe(shown);
      expect(jedi.announcement()).toBe("Caption deleted.");
    }));

  it("another User's Post delete discards every Draft on the Post with the Post notice", () =>
    withLive(async (jedi, guard, mem) => {
      guard.report(Symbol("add caption"), true, jedi.draftScopes.post);
      guard.report(Symbol("caption comment"), true, jedi.captionComments.draftScope);
      withoutPost1();
      mem.emit(pokeOn(Channel.posts));
      await settle();

      expect(guard.notice()).toBe(POST_DELETED);
      expect(guard.hasDraft()).toBe(false);
      expect(jedi.selectedPost()?.id).toBe(3);
    }));

  it("another User's Caption delete discards its panel's Drafts with the Caption notice", () =>
    withLive(async (jedi, guard, mem) => {
      const shown = jedi.selectedCaption()!.id;
      const outside = Symbol("add caption");
      guard.report(outside, true, jedi.draftScopes.post);
      guard.report(Symbol("caption comment"), true, jedi.captionComments.draftScope);
      withoutCaption(shown);
      mem.emit(pokeOn(Channel.postCaption(1)));
      await settle();

      expect(guard.notice()).toBe(CAPTION_DELETED);
      expect(guard.hasDraftFor(outside), "a Draft outside the Caption stays").toBe(true);
      expect(jedi.selectedCaption()?.id).not.toBe(shown);
    }));
});

describe("createJediPage — the Post and Caption edits (#187)", () => {
  // Category index 3 is Animals: Posts 1 and 3, in that rank.
  const ANIMALS = 3;
  const T6 = "This Post is no longer in Animals. Your unsaved changes may not apply.";
  const LEFT = "This Post is no longer in Animals.";
  // The back-end after another User's edit: Post 1 is only in Landscape.
  const post1LeavesAnimals = () =>
    postListMock.mockResolvedValue(
      RANKED_POSTS.map((p) => (p.id === 1 ? { ...p, categories: [CAT[1]] } : p)),
    );
  it("a change of the shown Post or Caption closes its edit", () =>
    withLive(async (jedi) => {
      jedi.captionOwner.edit.setOpen(true);
      jedi.selectCaption(captionsFor(1)[1].id);
      await settle();
      expect(jedi.captionOwner.edit.open()).toBe(false);

      jedi.postOwner.edit.setOpen(true);
      jedi.selectPost(2);
      await settle();
      expect(jedi.postOwner.edit.open()).toBe(false);
      jedi.selectPost(1);
      await settle();
      expect(jedi.postOwner.edit.open(), "a return does not reopen it").toBe(false);
    }));

  it("postOwner.save saves the changes, refetches at once and speaks", () =>
    withLive(async (jedi) => {
      const before = postListMock.mock.calls.length;
      await jedi.postOwner.save(1, { title: "Big Jedi" });
      expect(postUpdateMock).toHaveBeenCalledWith(1, { title: "Big Jedi" });
      expect(postListMock.mock.calls.length).toBeGreaterThan(before);
      expect(jedi.announcement()).toBe("Post saved.");
    }));

  it("captionOwner.save saves the text, refetches at once and speaks", () =>
    withLive(async (jedi) => {
      const id = jedi.selectedCaption()!.id;
      const before = captionListForPostMock.mock.calls.length;
      await jedi.captionOwner.save(id, "New text");
      expect(captionUpdateMock).toHaveBeenCalledWith(id, "New text");
      expect(captionListForPostMock.mock.calls.length).toBeGreaterThan(before);
      expect(jedi.announcement()).toBe("Caption saved.");
    }));

  it("an Event Category leave keeps the Post with a Draft and asks once; Keep editing keeps it", () =>
    withLive(async (jedi, guard, mem) => {
      jedi.setSelectedCategory(ANIMALS);
      const draft = Symbol("comment");
      guard.report(draft, true, jedi.postComments.draftScope);
      post1LeavesAnimals();
      mem.emit(pokeOn(Channel.posts));
      await settle();

      expect(jedi.selectedPost()?.id, "the Post stays shown").toBe(1);
      expect(guard.pending()).toBe(true);
      expect(guard.question()).toBe(T6);
      guard.cancelMove();
      mem.emit(pokeOn(Channel.posts));
      await settle();
      expect(guard.pending(), "once per leave").toBe(false);
      expect(jedi.selectedPost()?.id).toBe(1);

      // The last Draft ends: the top-ranked Post in the Category shows.
      guard.report(draft, false);
      await settle();
      expect(jedi.selectedPost()?.id).toBe(3);
      expect(jedi.announcement()).toBe(LEFT);
    }));
});

describe("createJediPage — a Draft outside the Post, such as the New Post Draft (#214)", () => {
  // The New Post Draft has no scope.
  const newPost = Symbol("new post");
  // The Post scope (#271).
  const postScope = (jedi: JediPage) => jedi.draftScopes.post;
  // The Post's two Comments panels: one opens at a time (#210).
  const PANELS = ["postComments", "captionComments"] as const;
  // Open the Post edit and one Comments panel, as the Post's own forms.
  const openPostForms = (jedi: JediPage, panel: (typeof PANELS)[number]) => {
    jedi.postOwner.edit.setOpen(true);
    jedi[panel].setOpen(true);
    expect(jedi[panel].open(), "the panel opens").toBe(true);
  };
  const expectPostFormsClosed = (jedi: JediPage, guard: DraftGuard) => {
    expect(jedi.postOwner.edit.open(), "the Post edit closes").toBe(false);
    expect(jedi.postComments.open(), "the Comments panel closes").toBe(false);
    expect(jedi.captionComments.open(), "the Caption Comments panel closes").toBe(false);
    expect(guard.hasDraftIn(postScope(jedi)), "no Draft in the Post scope").toBe(false);
  };

  it.each(PANELS)(
    "a Post change does not ask about it, and still closes the Post's forms (%s)",
    (panel) =>
      withLive(async (jedi, guard) => {
        guard.report(newPost, true);
        openPostForms(jedi, panel);
        jedi.selectPost(2);
        expect(guard.pending()).toBe(false);
        expect(jedi.selectedPost()?.id).toBe(2);
        expect(guard.hasDraftFor(newPost)).toBe(true);
        expectPostFormsClosed(jedi, guard);
      }),
  );
});

describe("createJediPage — the shown Post's like state (#122)", () => {
  const like = (postId: number, likeCount: number, liked: boolean): Like => ({
    id: postId,
    likeCount,
    liked,
  });

  it("has no like state on the anonymous landing (no feed connected)", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedPostLike()).toBeUndefined();
      expect(postGetLikeMock).not.toHaveBeenCalled();
    }));

  it("loads the shown Post's like state once a feed connects, and re-keys with the selection", async () => {
    const mem = memoryFeed();
    // The test runs outside the root's owner; re-enter it (as above).
    const { jedi, owner, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      return { jedi: flushing(jedi), owner: getOwner(), dispose };
    });
    await tick();
    await tick();
    runWithOwner(owner, () => jedi.connectFeed(mem.feed));
    await tick();
    await tick();
    expect(jedi.selectedPostLike()).toEqual(like(1, 10, false));

    jedi.selectPost(2);
    await tick();
    await tick();
    expect(jedi.selectedPostLike()).toEqual(like(2, 20, false));

    dispose();
  });

  it("subscribes to the shown Post's Like Channel, and moves it with the selection", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    expect(mem.held()).toContainEqual(Channel.postLike(1));

    jedi.selectPost(2);
    await tick();
    expect(mem.held()).not.toContainEqual(Channel.postLike(1));
    expect(mem.held()).toContainEqual(Channel.postLike(2));

    dispose();
  });

  it("a poke for the Post shown refetches its like state, so another User's Like shows", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();

    postGetLikeMock.mockResolvedValue(like(1, 11, false));
    mem.emit(pokeOn(Channel.postLike(1)));
    await tick();
    await tick();
    expect(jedi.selectedPostLike()).toEqual(like(1, 11, false));

    // A poke for a Post that is not selected does not refetch.
    const callsBefore = postGetLikeMock.mock.calls.length;
    mem.emit(pokeOn(Channel.postLike(2)));
    await tick();
    expect(postGetLikeMock.mock.calls.length).toBe(callsBefore);

    dispose();
  });

  it("togglePostLike sets the shown Post's like to the opposite state, then back", async () => {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();

    await jedi.togglePostLike();
    expect(postToggleLikeMock).toHaveBeenLastCalledWith(1, true);
    expect(jedi.selectedPostLike()).toEqual(like(1, 11, true));

    await jedi.togglePostLike();
    expect(postToggleLikeMock).toHaveBeenLastCalledWith(1, false);
    expect(jedi.selectedPostLike()).toEqual(like(1, 10, false));

    dispose();
  });

  it("togglePostLike does nothing without a like state (anonymous landing)", () =>
    withAnonymousJedi(async (jedi) => {
      await jedi.togglePostLike();
      expect(postToggleLikeMock).not.toHaveBeenCalled();
    }));
});

describe("createJediPage — the immediate local Like, synced from the server (#122)", () => {
  const like = (postId: number, likeCount: number, liked: boolean): Like => ({
    id: postId,
    likeCount,
    liked,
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
  // A live Feed; `poke` fires a `post_like` poke by hand.
  async function withLiveFeed(run: (jedi: JediPage, poke: (id: number) => void) => Promise<void>) {
    const mem = memoryFeed();
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    try {
      await run(jedi, (postId) => mem.emit(pokeOn(Channel.postLike(postId))));
    } finally {
      dispose();
    }
  }

  it("shows the Like at once, before the back-end answers", () =>
    withLiveFeed(async (jedi) => {
      const answer = deferred<Like>();
      postToggleLikeMock.mockReturnValueOnce(answer.promise);

      const done = jedi.togglePostLike();
      expect(jedi.selectedPostLike()).toEqual(like(1, 11, true));

      answer.resolve(like(1, 11, true));
      await done;
    }));

  it("shows the back-end's view once it answers, with other Users' Likes", () =>
    withLiveFeed(async (jedi) => {
      // Another User liked the Post too, so the back-end's count is higher.
      postToggleLikeMock.mockResolvedValueOnce(like(1, 12, true));
      postGetLikeMock.mockResolvedValue(like(1, 12, true));

      await jedi.togglePostLike();
      await tick();
      expect(jedi.selectedPostLike()).toEqual(like(1, 12, true));
    }));

  it("rolls the Like back and rejects when the back-end fails", () =>
    withLiveFeed(async (jedi) => {
      postToggleLikeMock.mockRejectedValueOnce(new Error("Network down"));

      await expect(jedi.togglePostLike()).rejects.toThrow("Network down");
      await tick();
      expect(jedi.selectedPostLike()).toEqual(like(1, 10, false));
    }));

  it("ignores an older read that lands after the toggle (the race)", () =>
    withLiveFeed(async (jedi, poke) => {
      // Another User's poke starts a read that ends after our toggle.
      const olderRead = deferred<Like>();
      postGetLikeMock.mockReturnValueOnce(olderRead.promise);
      poke(1);
      await tick();

      await jedi.togglePostLike();
      olderRead.resolve(like(1, 10, false)); // read before our Like committed
      await tick();
      await tick();
      expect(jedi.selectedPostLike()).toEqual(like(1, 11, true));
    }));

  it("keeps fast clicks: the last wanted state wins, sent in order", () =>
    withLiveFeed(async (jedi) => {
      const first = deferred<Like>();
      postToggleLikeMock.mockReturnValueOnce(first.promise);

      const like1 = jedi.togglePostLike(); // like
      const unlike = jedi.togglePostLike(); // unlike, while the like is in flight
      expect(jedi.selectedPostLike()).toEqual(like(1, 10, false));

      first.resolve(like(1, 11, true));
      await Promise.all([like1, unlike]);
      await tick();
      expect(postToggleLikeMock.mock.calls).toEqual([
        [1, true],
        [1, false],
      ]);
      expect(jedi.selectedPostLike()).toEqual(like(1, 10, false));
    }));

  it("keeps each Post's last wanted state when the User moves to another Post mid-toggle", () =>
    withLiveFeed(async (jedi) => {
      const first = deferred<Like>();
      postToggleLikeMock.mockReturnValueOnce(first.promise);

      const p1Like = jedi.togglePostLike(); // Post 1: like
      const p1Unlike = jedi.togglePostLike(); // Post 1: unlike, while the like is in flight
      jedi.selectPost(2);
      await tick();
      await tick();
      const p2Like = jedi.togglePostLike(); // Post 2: like
      expect(jedi.selectedPostLike()).toEqual(like(2, 21, true));

      first.resolve(like(1, 11, true));
      await Promise.all([p1Like, p1Unlike, p2Like]);
      expect(postToggleLikeMock.mock.calls).toEqual([
        [1, true],
        [1, false],
        [2, true],
      ]);
    }));

  it("drops a queued Like at logout, so the next User's session never sends it", async () => {
    const mem = memoryFeed();
    const { jedi, logout, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      // The live session lives in its own scope, like the route's LiveFeed;
      // ending that scope is a logout.
      const logout = createRoot((end) => {
        jedi.connectFeed(mem.feed);
        return end;
      });
      return { jedi: flushing(jedi), logout, dispose };
    });
    await tick();
    await tick();
    const first = deferred<Like>();
    postToggleLikeMock.mockReturnValueOnce(first.promise);

    const done = jedi.togglePostLike(); // like, in flight
    void jedi.togglePostLike(); // unlike, queued
    logout();

    first.resolve(like(1, 11, true));
    await done;
    expect(postToggleLikeMock.mock.calls).toEqual([[1, true]]);
    dispose();
  });
});

describe("createJediPage — the shown Caption's like state (#123)", () => {
  const like = (id: number, likeCount: number, liked: boolean): Like => ({ id, likeCount, liked });
  async function withLiveFeed(
    run: (jedi: JediPage, mem: ReturnType<typeof memoryFeed>) => Promise<void>,
    mem = memoryFeed(),
  ) {
    const { jedi, dispose } = createRoot((dispose) => {
      const jedi = createJediPage({ api });
      jedi.connectFeed(mem.feed);
      return { jedi: flushing(jedi), dispose };
    });
    await tick();
    await tick();
    try {
      await run(jedi, mem);
    } finally {
      dispose();
    }
  }

  it("has no Caption like state on the anonymous landing (no feed connected)", () =>
    withAnonymousJedi((jedi) => {
      expect(jedi.selectedCaptionLike()).toBeUndefined();
      expect(captionGetLikeMock).not.toHaveBeenCalled();
    }));

  it("loads the shown Caption's like state, and re-keys with the Caption selection", () =>
    withLiveFeed(async (jedi) => {
      // Post 1's winning Caption is Caption 1.
      expect(jedi.selectedCaptionLike()).toEqual(like(1, 100, false));

      jedi.selectCaption(2);
      await tick();
      await tick();
      expect(jedi.selectedCaptionLike()).toEqual(like(2, 200, false));
    }));

  it("re-keys with the Post selection: the new Post's winning Caption", () =>
    withLiveFeed(async (jedi) => {
      jedi.selectPost(3); // Post 3's Captions rank [6, 8]: a 2-2 tie by id.
      await tick();
      await tick();
      await tick();
      expect(jedi.selectedCaptionLike()).toEqual(like(6, 600, false));
    }));

  it("subscribes to the shown Caption's Like Channel, and moves it with the selection", () =>
    withLiveFeed(async (jedi, mem) => {
      expect(mem.held()).toContainEqual(Channel.captionLike(1));

      jedi.selectCaption(2);
      await tick();
      expect(mem.held()).not.toContainEqual(Channel.captionLike(1));
      expect(mem.held()).toContainEqual(Channel.captionLike(2));
    }));

  it("a poke for the Caption shown refetches its like state, so another User's Like shows", () =>
    withLiveFeed(async (jedi, mem) => {
      captionGetLikeMock.mockResolvedValue(like(1, 101, false));
      mem.emit(pokeOn(Channel.captionLike(1)));
      await tick();
      await tick();
      expect(jedi.selectedCaptionLike()).toEqual(like(1, 101, false));

      // A poke for a Caption that is not selected does not refetch.
      const callsBefore = captionGetLikeMock.mock.calls.length;
      mem.emit(pokeOn(Channel.captionLike(2)));
      await tick();
      expect(captionGetLikeMock.mock.calls.length).toBe(callsBefore);
    }));

  it("refetches the Caption like state when the socket (re)connects", async () => {
    await withLiveFeed(async (jedi, mem) => {
      captionGetLikeMock.mockResolvedValue(like(1, 105, false));
      mem.setConnected(true);
      await tick();
      await tick();
      expect(jedi.selectedCaptionLike()).toEqual(like(1, 105, false));
    }, memoryFeed(false));
  });

  it("toggleCaptionLike sets the shown Caption's like to the opposite state, then back", () =>
    withLiveFeed(async (jedi) => {
      await jedi.toggleCaptionLike();
      expect(captionToggleLikeMock).toHaveBeenLastCalledWith(1, true);
      expect(jedi.selectedCaptionLike()).toEqual(like(1, 101, true));

      await jedi.toggleCaptionLike();
      expect(captionToggleLikeMock).toHaveBeenLastCalledWith(1, false);
      expect(jedi.selectedCaptionLike()).toEqual(like(1, 100, false));
      expect(postToggleLikeMock).not.toHaveBeenCalled();
    }));
});

describe("createJediPage — the User's own Post create (#283)", () => {
  it("a postCreated call refetches the Posts at once, with no poke", () =>
    // The anonymous view-model has no Feed, so no poke can arrive.
    withAnonymousJedi(async (jedi) => {
      const before = postListMock.mock.calls.length;
      jedi.postCreated();
      await tick();
      expect(postListMock.mock.calls.length).toBeGreaterThan(before);
    }));
});
