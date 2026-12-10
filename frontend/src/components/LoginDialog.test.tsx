import { describe, it, expect, vi, beforeAll, beforeEach } from "vite-plus/test";
import { createSignal, flush, Show } from "solid-js";
import { fireEvent, render, screen, within, waitFor } from "@solidjs/testing-library";
import userEvent from "@testing-library/user-event";
import { stubDialogModal } from "~/lib/test-utils";
import { AuthProvider } from "./AuthContext";
import LoginDialog from "./LoginDialog";

beforeAll(stubDialogModal);

vi.mock("~/lib/backend-rpc", () => ({
  backendRpc: {
    auth: {
      login: vi.fn(),
      logoff: vi.fn(),
    },
  },
}));

// A login loads the User's profile through the `jediApi` seam (#119); stub it so
// the identity resolves offline.
vi.mock("~/lib/jedi/jedi-api", () => ({
  jediApi: {
    profile: {
      get: () => Promise.resolve({ id: 1000, name: "demo1", avatarUrl: "" }),
    },
  },
}));

// The Nav's role: it owns the open state, and mounts the dialog to open it.
// `openLogin` opens it and returns the new dialog.
function renderDialog() {
  const [open, setOpen] = createSignal(false);
  render(() => (
    <AuthProvider>
      <button type="button" onClick={() => setOpen(true)}>
        open-login
      </button>
      <Show when={open()}>
        <LoginDialog onClose={() => setOpen(false)} />
      </Show>
    </AuthProvider>
  ));
  const user = userEvent.setup();
  const openLogin = async () => {
    await user.click(screen.getByRole("button", { name: "open-login" }));
    const dialog = screen.getByRole("dialog") as HTMLDialogElement;
    return { dialog, form: within(dialog) };
  };
  const shown = () => screen.queryByRole("dialog", { hidden: true });
  // The fields open empty and are required, so type the credentials first.
  const submitLogin = async (form: ReturnType<typeof within>) => {
    await user.type(form.getByLabelText(/username/i), "demo1");
    await user.type(form.getByLabelText(/password/i), "welcome");
    await user.click(form.getByRole("button", { name: /^log in$/i }));
  };
  return { user, open, openLogin, shown, submitLogin };
}

describe("<LoginDialog />", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens as a modal named by its Login heading", async () => {
    const { openLogin, shown } = renderDialog();
    expect(shown()).toBeNull();

    const { dialog } = await openLogin();

    expect(dialog.open).toBe(true);
    expect(screen.getByRole("dialog", { name: "Log In" })).toBe(dialog);
  });

  it("closes after a successful login and reports the close", async () => {
    const { backendRpc } = await import("~/lib/backend-rpc");
    // eslint-disable-next-line @typescript-eslint/unbound-method
    vi.mocked(backendRpc.auth.login).mockResolvedValueOnce({ result: { success: true } });
    const { open, openLogin, shown, submitLogin } = renderDialog();
    const { form } = await openLogin();

    await submitLogin(form);

    await waitFor(() => expect(shown()).toBeNull());
    expect(open()).toBe(false);
  });

  it("stays open and shows the error after a failed login", async () => {
    const { backendRpc } = await import("~/lib/backend-rpc");
    // eslint-disable-next-line @typescript-eslint/unbound-method
    vi.mocked(backendRpc.auth.login).mockRejectedValueOnce(new Error("Invalid credentials"));
    const { openLogin, submitLogin } = renderDialog();
    const { dialog, form } = await openLogin();

    await submitLogin(form);

    expect(await form.findByText("Invalid credentials")).toBeInTheDocument();
    expect(dialog.open).toBe(true);
  });

  it("closes on Cancel and reports the close", async () => {
    const { user, open, openLogin, shown } = renderDialog();
    const { form } = await openLogin();

    await user.click(form.getByRole("button", { name: "Cancel" }));

    expect(shown()).toBeNull();
    expect(open()).toBe(false);
  });

  it("Escape closes it and reports the close", async () => {
    const { open, openLogin, shown } = renderDialog();
    const { dialog } = await openLogin();

    // A browser fires `cancel` on Escape.
    fireEvent(dialog, new Event("cancel", { cancelable: true }));

    expect(shown()).toBeNull();
    expect(open()).toBe(false);
  });

  it("a browser close during a login opens the dialog again; a failed login then shows its error (#278)", async () => {
    const { backendRpc } = await import("~/lib/backend-rpc");
    let failLogin!: (reason: unknown) => void;
    vi.mocked(
      // eslint-disable-next-line @typescript-eslint/unbound-method
      backendRpc.auth.login,
    ).mockReturnValueOnce(new Promise((_, reject) => (failLogin = reject)));
    const { open, openLogin, submitLogin } = renderDialog();
    const { dialog, form } = await openLogin();
    await submitLogin(form);

    expect(form.getByRole("button", { name: "Cancel" })).toHaveProperty("disabled", true);

    // A browser closes the dialog after repeated Escape, while the login waits.
    dialog.close();
    flush();
    expect(dialog.open, "the dialog opens again").toBe(true);
    expect(open()).toBe(true);

    failLogin(new Error("Invalid credentials"));
    expect(await form.findByText("Invalid credentials")).toBeInTheDocument();
    expect(dialog.open).toBe(true);
  });

  it("each open shows empty fields (#278)", async () => {
    const { user, openLogin } = renderDialog();
    const first = await openLogin();
    await user.type(first.form.getByLabelText(/username/i), "demo1");
    await user.type(first.form.getByLabelText(/password/i), "welcome");
    await user.click(first.form.getByRole("button", { name: "Cancel" }));

    const { form } = await openLogin();

    expect(form.getByLabelText(/username/i)).toHaveValue("");
    expect(form.getByLabelText(/password/i)).toHaveValue("");
  });

  it("shows no old error when it opens again", async () => {
    const { backendRpc } = await import("~/lib/backend-rpc");
    // eslint-disable-next-line @typescript-eslint/unbound-method
    vi.mocked(backendRpc.auth.login).mockRejectedValueOnce(new Error("Invalid credentials"));
    const { user, openLogin, submitLogin } = renderDialog();
    const first = await openLogin();
    await submitLogin(first.form);
    expect(await first.form.findByText("Invalid credentials")).toBeInTheDocument();
    await user.click(first.form.getByRole("button", { name: "Cancel" }));

    const { dialog, form } = await openLogin();

    expect(dialog.open).toBe(true);
    expect(form.queryByText("Invalid credentials")).toBeNull();
  });
});
