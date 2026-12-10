import {
  createEffect,
  createMemo,
  createSignal,
  createStore,
  createUniqueId,
  For,
  Show,
  untrack,
} from "solid-js";
import { jediApi, type JediApi } from "~/lib/jedi/jedi-api";
import type { HygieneCaps } from "~/types/backend";
import type { PostChanges, PostInput, PostView } from "~/types/jedi";
import { useDraftForm } from "~/components/DraftGuardContext";
import ModalDialog from "~/components/ModalDialog";

// The input's text fields, in form order. Each `maxLength` mirrors the back-end
// cap (`PostBmc::hygiene_rules`) and pins to it with `satisfies`, so a changed
// cap fails `tsc` (ADR-0029); the back-end stays the authoritative check.
type PostCaps = HygieneCaps["post"];
const TEXT_FIELDS = [
  {
    name: "title",
    label: "Title",
    type: "text",
    maxLength: 36 satisfies PostCaps["title"],
  },
  {
    name: "imageSrc",
    label: "Image URL",
    type: "url",
    maxLength: 1024 satisfies PostCaps["image_src"],
  },
  {
    name: "imageAlt",
    label: "Image description",
    type: "text",
    maxLength: 200 satisfies PostCaps["image_alt"],
  },
  {
    name: "photographer",
    label: "Photographer",
    type: "text",
    maxLength: 120 satisfies PostCaps["photographer"],
  },
  {
    name: "photographerUrl",
    label: "Photographer URL",
    type: "url",
    maxLength: 1024 satisfies PostCaps["photographer_url"],
  },
  {
    name: "sourceUrl",
    label: "Photo page URL",
    type: "url",
    maxLength: 1024 satisfies PostCaps["source_url"],
  },
] as const;

// The text fields an edit can change (#187): every field but the photo. The
// Post _is_ the photo, so the photo never changes.
const EDIT_FIELDS = ["title", "imageAlt", "photographer", "photographerUrl", "sourceUrl"] as const;

/** The text of each mode (#187). */
const MODE_TEXT = {
  create: {
    heading: "New Post",
    submit: "Post",
    pending: "Posting…",
    error: "Could not add the Post",
  },
  edit: {
    heading: "Edit Post",
    submit: "Save",
    pending: "Saving…",
    error: "Could not edit the Post",
  },
} as const;

const emptyInput = (): PostInput => ({
  title: "",
  imageSrc: "",
  imageAlt: "",
  photographer: "",
  photographerUrl: "",
  sourceUrl: "",
  categoryIds: [],
});

// The saved values of a Post, in the form's shape.
const inputOf = (post: PostView): PostInput => ({
  title: post.title,
  imageSrc: post.imageSrc,
  imageAlt: post.imageAlt,
  photographer: post.photographer,
  photographerUrl: post.photographerUrl,
  sourceUrl: post.sourceUrl,
  categoryIds: post.categories.map((c) => c.id),
});

// The Categories are one field: a change of order is no change.
const sameIds = (a: readonly number[], b: readonly number[]) =>
  a.length === b.length && a.every((id) => b.includes(id));

export interface PostDialogProps {
  /** The Jedi seam slice the dialog uses. Defaults to the real `jediApi`; a test
   *  injects an in-memory stand-in (the inject-or-default idiom). */
  api?: {
    categories: Pick<JediApi["categories"], "list">;
    posts: Pick<JediApi["posts"], "create">;
  };
  /** The Post to edit (#187). With it, the dialog is the edit mode, and its
   *  parent component keys it on the Post id. The mode is fixed for the dialog's life. */
  post?: PostView;
  /** Edit mode: save the changed fields (the view-model's `postOwner.save`).
   *  Rejects on failure. */
  onSave?: (changes: PostChanges) => Promise<void>;
  /** Called on Cancel, and after a create or a save: the parent component unmounts the
   *  dialog. */
  onClose?: () => void;
  /** Create mode: called once the create commits, before the close (#283).
   *  A failed create and a Cancel do not call it. */
  onCreated?: () => void;
}

/**
 * The one Post dialog: the create overlay (#120) and the Post edit (#187). It
 * is a `ModalDialog` form that opens on mount: its parent component mounts it to open
 * it, and unmounts it to close it (#214).
 *
 * The create mode is the New Post dialog, which `NewPostProvider` owns. The
 * submit never reloads the page; the dialog stays open until the back-end has
 * committed the Post, then calls `onCreated` and closes. The parent component's listener
 * refetches the Posts at once, so the new Post does not wait for the `posts`
 * poke (#283). It has a Draft while a text field is not blank after a trim,
 * or a Category is checked. The Draft has no scope, so only the logoff and a
 * route move ask about it (#214).
 *
 * The edit mode fills every field from the Post, with its Categories checked.
 * The photo URL shows, disabled: Save never sends it. The edit has a Draft
 * while a field differs from the saved Post, and Save stays disabled until
 * then. Save sends only the changed fields; the Categories count as one field.
 * A remote edit of the Post shows in each field that the User did not change.
 * The edit reports its Draft in the Post scope, which the Post card provides
 * (#271).
 *
 * In both modes, Cancel, Escape and a browser close are one Cancel: with a
 * Draft, it asks first, and a browser close opens the dialog again to ask.
 * While the write is in flight, none of them closes the dialog (#214). The
 * dialog builds on `ModalDialog` (#278), which owns the open, Escape, the
 * browser close and Tab, and on `useDraftForm` (#270) for the write.
 */
export default function PostDialog(props: PostDialogProps) {
  const api = props.api ?? jediApi;
  // The mode is fixed: the parent component keys an edit on its Post id. So
  // the reads here are one-time snapshots by design.
  const editing = untrack(() => props.post !== undefined);
  const text = MODE_TEXT[editing ? "edit" : "create"];
  // One id per instance: the New Post dialog and the Post edit each render one.
  const uid = createUniqueId();
  const headingId = `${uid}-heading`;
  const photoHintId = `${uid}-photo-hint`;

  // The saved Post's values (edit mode); undefined in create mode.
  const saved = createMemo(() => (props.post ? inputOf(props.post) : undefined));
  const initial = untrack(saved) ?? emptyInput();
  const [values, setValues] = createStore<PostInput>({
    ...initial,
    categoryIds: [...initial.categoryIds],
  });
  // A remote edit shows in each field that the User did not change (#187).
  // The compute reads the fields too: an effect callback reads no signal. So
  // the callback acts only when the saved Post changes.
  createEffect(
    () => ({ saved: saved(), fields: { ...values, categoryIds: [...values.categoryIds] } }),
    (now, before) => {
      const next = now.saved;
      const prev = before?.saved;
      if (!next || !prev || next === prev) return;
      const fields = now.fields;
      setValues((draft) => {
        for (const name of EDIT_FIELDS) {
          if (fields[name] === prev[name]) draft[name] = next[name];
        }
        if (sameIds(fields.categoryIds, prev.categoryIds)) {
          draft.categoryIds = [...next.categoryIds];
        }
      });
    },
  );
  // The edit's changed fields; none in create mode.
  const changes = (): PostChanges => {
    const base = saved();
    const changed: PostChanges = {};
    if (!base) return changed;
    for (const name of EDIT_FIELDS) {
      if (values[name] !== base[name]) changed[name] = values[name];
    }
    if (!sameIds(values.categoryIds, base.categoryIds))
      changed.categoryIds = [...values.categoryIds];
    return changed;
  };
  // The edit has a Draft while a field differs from the saved Post; the
  // create, while a text field is not blank after a trim, or a Category is
  // checked (#214).
  const dirty = () =>
    editing
      ? Object.keys(changes()).length > 0
      : TEXT_FIELDS.some((f) => values[f.name].trim() !== "") || values.categoryIds.length > 0;

  // Each open loads the taxonomy: the dialog mounts to open. The list is a
  // plain signal, not an async memo: a read never suspends, and a failure never
  // throws. A suspend inside the route's <Loading> (the Post edit) swaps the
  // route for the fallback and drops the open dialog (#123). The New Post
  // dialog sits above every error boundary, so a failure shows here with a
  // retry.
  const [categories, setCategories] =
    createSignal<Awaited<ReturnType<typeof api.categories.list>>>();
  const [categoryLoadFailed, setCategoryLoadFailed] = createSignal(false);
  // Retry clicks can overlap. Only the latest load counts, so an earlier one
  // that ends later cannot bring the error back or replace the list.
  let latestLoad = 0;
  const loadCategories = () => {
    const load = ++latestLoad;
    return api.categories.list().then(
      (list) => {
        if (load !== latestLoad) return;
        setCategories(list);
        setCategoryLoadFailed(false);
      },
      () => {
        if (load === latestLoad) setCategoryLoadFailed(true);
      },
    );
  };
  void loadCategories();
  const [categoryError, setCategoryError] = createSignal<string | null>(null);
  // The write of each mode. An edit sends only the changed fields.
  const write = editing
    ? async () => {
        await props.onSave?.(changes());
      }
    : async () => {
        await api.posts.create({
          title: values.title,
          imageSrc: values.imageSrc,
          imageAlt: values.imageAlt,
          photographer: values.photographer,
          photographerUrl: values.photographerUrl,
          sourceUrl: values.sourceUrl,
          categoryIds: [...values.categoryIds],
        });
        props.onCreated?.();
      };
  // The parent component unmounts the dialog to close it: on a Cancel, and after a saved
  // write. A write that ends after a browser close unmounted the edit does not
  // close the next dialog (PR #216 review).
  const closeDialog = () => props.onClose?.();
  const form = useDraftForm({
    dirty,
    // An accessor: the hook reads the step at each Cancel (`close`).
    close: () => closeDialog,
    write,
    fallbackError: text.error,
    onSaved: closeDialog,
  });

  const toggleCategory = (id: number, checked: boolean) =>
    setValues((draft) => {
      draft.categoryIds = checked
        ? [...draft.categoryIds, id]
        : draft.categoryIds.filter((c) => c !== id);
    });

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault();
    // A native `required` cannot say "at least one of this group".
    if (values.categoryIds.length === 0) {
      setCategoryError("Choose at least one Category");
      return;
    }
    setCategoryError(null);
    await form.submit();
  };

  const error = () => categoryError() ?? form.error();

  return (
    // The Cancel asks first with a Draft, so a browser close opens the dialog
    // again before it. While the write is in flight, the dialog is busy: a
    // failed write keeps the text and shows its error (PR #216 review).
    <ModalDialog
      onCancel={form.cancel}
      busy={form.pending()}
      reopen={dirty()}
      labelledBy={headingId}
      class="max-w-md"
    >
      <form onSubmit={handleSubmit} class="space-y-4">
        <h2 id={headingId} class="text-xl font-bold">
          {text.heading}
        </h2>

        <Show when={error()}>
          <div role="alert" class="rounded bg-red-100 p-2 text-red-700">
            {error()}
          </div>
        </Show>

        <For each={TEXT_FIELDS}>
          {(field) => {
            // The photo cannot change (#187): an edit shows it, disabled.
            const photo = editing && field.name === "imageSrc";
            return (
              <div>
                <label for={`${uid}-${field.name}`} class="block text-sm font-medium">
                  {field.label}
                </label>
                <input
                  id={`${uid}-${field.name}`}
                  name={field.name}
                  type={field.type}
                  maxlength={field.maxLength}
                  required
                  disabled={photo}
                  aria-describedby={photo ? photoHintId : undefined}
                  value={values[field.name]}
                  onInput={(e) => {
                    const next = e.currentTarget.value;
                    setValues((draft) => {
                      draft[field.name] = next;
                    });
                  }}
                  class="theme-input mt-1 disabled:opacity-50"
                />
                <Show when={photo}>
                  <p id={photoHintId} class="mt-1 text-sm text-(--theme-muted)">
                    The photo cannot change.
                  </p>
                </Show>
              </div>
            );
          }}
        </For>

        <fieldset>
          <legend class="text-sm font-medium">Categories</legend>
          <Show when={categoryLoadFailed()}>
            <div
              role="alert"
              class="mt-1 flex items-center gap-2 rounded bg-red-100 p-2 text-red-700"
            >
              Could not load the Categories.
              <button type="button" onClick={() => void loadCategories()} class="underline">
                Retry
              </button>
            </div>
          </Show>
          <div class="mt-1 flex flex-wrap gap-x-4 gap-y-1">
            <For each={categories()}>
              {(category) => (
                <label class="flex items-center gap-1">
                  <input
                    type="checkbox"
                    name="categoryIds"
                    value={category.id}
                    checked={values.categoryIds.includes(category.id)}
                    onChange={(e) => toggleCategory(category.id, e.currentTarget.checked)}
                  />
                  {category.name}
                </label>
              )}
            </For>
          </div>
        </fieldset>

        <div class="flex justify-end gap-2">
          <button
            type="button"
            disabled={form.pending()}
            onClick={form.cancel}
            class="theme-button disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={form.pending() || (editing && !dirty())}
            class="theme-button-primary disabled:opacity-50"
          >
            {form.pending() ? text.pending : text.submit}
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
