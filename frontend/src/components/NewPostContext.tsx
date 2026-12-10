import {
  createContext,
  createEffect,
  createSignal,
  flush,
  onCleanup,
  Show,
  useContext,
  type ParentComponent,
} from "solid-js";
import { useBeforeLeave, useIsRouting } from "@solidjs/router";
import { useAuth } from "~/components/AuthContext";
import PostDialog, { type PostDialogProps } from "~/components/PostDialog";

/** The app's one New Post dialog (#214). */
export interface NewPost {
  /** Open the dialog. `opener` is the button that opened it: focus returns to
   *  it after the close. */
  open: (opener: HTMLElement) => void;
  /** Run `listener` after each Post create commits (#283). The caller's
   *  reactive scope owns the listener: it ends with that scope. */
  onCreated: (listener: () => void) => void;
}

/** Without a provider, an open does nothing and no create runs: a component
 *  test without the app shell renders no dialog. */
const NewPostContext = createContext<NewPost>({ open: () => {}, onCreated: () => {} });

export interface NewPostProviderProps {
  /** Passed through to the dialog (the inject-or-default idiom). */
  api?: PostDialogProps["api"];
}

/**
 * The one New Post dialog (#214), in `App.tsx` inside `AuthProvider` and
 * `DraftGuardProvider`.
 * The Nav's New Post and the Add in the Post actions open it. It mounts the
 * dialog to open it, and unmounts it to close it, so each close empties the
 * form. After a close, focus returns to the opener; if the opener is gone,
 * focus stays on the page body.
 *
 * A route move closes the dialog when the move starts, so no text can be
 * typed while the next page loads (#221 review). The close is a
 * `useBeforeLeave` listener: it runs before the move, so the move's transition
 * does not hold it until the page loads. With a Draft, the guard's route-move
 * question asks first, and its listener holds the move. After "Discard", the
 * guard runs the move again through every listener, so the close runs then. A
 * refused move never starts. While a route move loads, an open does nothing.
 *
 * A logoff closes the dialog too (#221 review). The logoff asks about the
 * Draft first. A dialog opened while the logoff waits for the back-end closes
 * when the logoff ends.
 *
 * Each committed create calls every create listener one time, before the
 * close (#283). A failed create and a Cancel call none. A listener that
 * throws does not fail the create or skip the others. The Jedi route adds
 * one, so the User's own new Post shows at once: it does not wait for the
 * `posts` poke. On another route, no listener exists, and the Jedi route
 * loads the Posts fresh when it mounts.
 */
export const NewPostProvider: ParentComponent<NewPostProviderProps> = (props) => {
  const [opener, setOpener] = createSignal<HTMLElement>();
  const listeners = new Set<() => void>();
  const onCreated = (listener: () => void): void => {
    listeners.add(listener);
    onCleanup(() => listeners.delete(listener));
  };
  // A listener's throw must not fail the create, which has committed: the
  // dialog would keep the Draft, and a second submit would add a second Post.
  // It must not skip the other listeners either. The console reports it.
  const created = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch (e) {
        console.error("[NewPost] A create listener failed:", e);
      }
    }
  };
  const closeOn = (el: HTMLElement | undefined) => {
    setOpener(undefined);
    if (el?.isConnected) el.focus();
  };
  const close = () => closeOn(opener());
  // The guard's listener runs first (`DraftGuardProvider` is outside), so a
  // move that it holds for its question is prevented here. The flush commits
  // the close before the move starts: the move's transition would hold a
  // write made with it until the next page loads.
  useBeforeLeave((e) => {
    if (e.defaultPrevented || !opener()) return;
    close();
    flush();
  });
  const isRouting = useIsRouting();
  // The effect acts when the login state changes, as the dialog it closes is
  // open then. The compute reads the opener too: an effect callback reads no
  // signal.
  const { isAuthenticated } = useAuth();
  createEffect(
    () => ({ loggedIn: isAuthenticated(), el: opener() }),
    (now, prev) => {
      if (now.loggedIn === prev?.loggedIn) return;
      if (!now.loggedIn && now.el) closeOn(now.el);
    },
  );

  return (
    <NewPostContext value={{ open: (el) => !isRouting() && setOpener(el), onCreated }}>
      {props.children}
      <Show when={opener()}>
        <PostDialog api={props.api} onCreated={created} onClose={close} />
      </Show>
    </NewPostContext>
  );
};

export function useNewPost(): NewPost {
  return useContext(NewPostContext);
}
