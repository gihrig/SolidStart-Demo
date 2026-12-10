import { createDeferred, createSignal, onCleanup, refresh, type Accessor } from "solid-js";
import { selectedChannel, type Channel } from "~/lib/channel";
import type { Feed } from "~/lib/feed";
import type { Like } from "~/types/jedi";

/** The inputs of one Like state: the target shown, and its two back-end calls. */
export interface LikeStateDeps {
  /** The id of the Like target shown (a Post or a Caption); undefined for none. */
  selectedId: Accessor<number | undefined>;
  /** The Channel of a target's Like count: `Channel.postLike` or
   *  `Channel.captionLike`. */
  channel: (id: number) => Channel;
  getLike: (id: number) => Promise<Like>;
  toggleLike: (id: number, liked: boolean) => Promise<Like>;
}

/** The User's Like state of the selected target, and its two actions. */
export interface LikeState {
  /** The live count and whether the User likes the selected target.
   *  Undefined while it loads, and while no live session is connected. */
  like: Accessor<Like | undefined>;
  /** Like or unlike the selected target: the opposite of the state shown. The
   *  change shows at once, then the back-end's answer replaces it; a click while
   *  a toggle runs counts too. A no-op without a like state. Rejects, and rolls
   *  the Like back, when the back-end fails. */
  toggle: () => Promise<void>;
}

/**
 * The Like state of one Like target kind (#122, #123): the server read, the
 * wanted-state overlay, the send loop, and the race fix. `createJediPage` makes
 * one for the Post and one for the Caption.
 *
 * It returns the public state, `state`, and `connectFeed`, which holds the
 * Subscription on the Channel of the target shown (ADR-0028). A poke and the
 * resync call after a (re)connect each reread the like state. With no Feed, as
 * on the anonymous landing page, the state stays empty: the read needs a login.
 */
export function createLikeState(deps: LikeStateDeps): {
  state: LikeState;
  /** Hold the Subscription on the Feed (#120): the Channel of the target
   *  shown. A connected Feed means a logged-in User, so the read loads now.
   *  The caller's scope (logout) releases the Subscription and drops the
   *  wanted Likes. */
  connectFeed: (feed: Feed) => void;
} {
  const { selectedId, channel, getLike, toggleLike } = deps;

  // True while a Feed is connected (`connectFeed`): a logged-in User. The read
  // needs a login, so the state loads only while live. When it turns false
  // (logout), the wanted states drop, so a queued send never goes out with the
  // next User's cookie (#122 review).
  // `connectFeed` runs in the body of the component that holds the Feed, and
  // its cleanup runs in that owner too, so the flag opts in to a write there.
  const [live, setLive] = createSignal(false, { ownedWrite: true });

  // The server read re-keys with the selected target, and only while live. A
  // deferred memo keeps its last answer while a new read runs, and holds no
  // other change. The loading value means the first read never suspends: under
  // the route's <Loading> that would swap the page for the fallback at login
  // (#123). So match on the answer's id, and never show a previous target's
  // like state.
  const serverRead = createDeferred<Like | undefined>(
    () => {
      const id = live() ? selectedId() : undefined;
      return id === undefined ? undefined : getLike(id);
    },
    { loadingValue: undefined },
  );
  // The back-end's answer to the last send, shown until the reread after it
  // lands, so the Like does not jump back to the state from before the click.
  const [answer, setAnswer] = createSignal<Like>();
  const serverLike = (): Like | undefined => {
    const result = answer() ?? serverRead();
    return live() && result?.id === selectedId() ? result : undefined;
  };

  // The User's latest wanted like state of each target that the back-end has
  // not confirmed yet (id -> liked). A click sets it, so the Like shows at once.
  // One entry per target, so moving to another target mid-toggle loses no click.
  // The send loop reads `wanted`: a signal read lags its write until the flush.
  // The `connectFeed` cleanup clears it, so it opts in to that owned write.
  let wanted: ReadonlyMap<number, boolean> = new Map();
  const [pendingLikes, setPendingLikes] = createSignal(wanted, { ownedWrite: true });
  const setWanted = (next: ReadonlyMap<number, boolean>) => {
    wanted = next;
    setPendingLikes(next);
  };

  // What the User sees: the server state with the wanted state laid over it.
  // The count moves by one from the server count. A read that lands while a
  // toggle runs updates only the server layer, so it cannot undo the click.
  const like = (): Like | undefined => {
    const server = serverLike();
    const liked = server && pendingLikes().get(server.id);
    if (!server || liked === undefined || liked === server.liked) return server;
    return {
      id: server.id,
      likeCount: server.likeCount + (liked ? 1 : -1),
      liked,
    };
  };

  // Reread the target shown. The answer of a send stays until the reread lands.
  // A newer reread supersedes an older one still in flight, which would
  // otherwise land last and show the state from before the click (#122 review).
  const reread = async (): Promise<void> => {
    try {
      await refresh(serverRead);
    } finally {
      setAnswer(undefined);
    }
  };

  // One send runs at a time. It sends each target's wanted state until the
  // back-end's answer matches the newest one, so fast clicks end in the last
  // wanted state, sent in order. The toggle sends the wanted state, not a flip,
  // so a repeat is a no-op on the back-end.
  let sending: Promise<void> | undefined;
  const sendPendingLikes = async (): Promise<void> => {
    const confirmed = new Map<number, Like>();
    const unconfirmed = () => [...wanted].find(([id, liked]) => confirmed.get(id)?.liked !== liked);
    try {
      for (let next = unconfirmed(); next; next = unconfirmed()) {
        const [id, liked] = next;
        confirmed.set(id, await toggleLike(id, liked));
      }
      // Show the selected target's answer; another target's answer must not
      // replace the selected target's like state.
      const result = confirmed.get(selectedId() ?? Number.NaN);
      if (result) setAnswer(result);
    } finally {
      // Confirmed or failed, drop the wanted states: a failure rolls back to the
      // server state. Then reread.
      setWanted(new Map());
      sending = undefined;
      void reread().catch(() => {});
    }
  };
  // Every caller awaits the running send, so each one sees its failure.
  const toggle = (): Promise<void> => {
    const current = like();
    if (!current) return Promise.resolve();
    setWanted(new Map(wanted).set(current.id, !current.liked));
    sending ??= sendPendingLikes();
    return sending;
  };

  // Only the held Channel reaches the handler (ADR-0028). A poke and the
  // resync call after a (re)connect each reread the target shown.
  const connectFeed = (feed: Feed): void => {
    setLive(true);
    onCleanup(() => {
      setLive(false);
      setWanted(new Map());
    });
    feed.subscribe(selectedChannel(selectedId, channel), () => void reread().catch(() => {}));
  };

  return { state: { like, toggle }, connectFeed };
}
