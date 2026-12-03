import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RepositorySummary } from "@/lib/tower/read";
import { towerLoginLine } from "@/lib/tower/ui";

/**
 * S-226 (#494) — the `/tower` page body (Layer 2, jsdom): the repository list,
 * the register dialog, the show-once reveal, the confirmations and the
 * threshold field. The five Server Actions are mocked at the module boundary.
 *
 * Cases (test plan v1.4 §3.8): TC-226-03, -04, -06, -07, -08, -11, -12, -14, -15.
 * TC-226-11 changed with S-230 (Wave B verifier A-62): the "hierarchy arrives
 * with the next wave" note is removed now that the hierarchy exists.
 */

const actions = vi.hoisted(() => ({
  registerTowerRepository: vi.fn(),
  rotateTowerToken: vi.fn(),
  revokeTowerToken: vi.fn(),
  removeTowerRepository: vi.fn(),
  setTowerStaleThreshold: vi.fn(),
}));
vi.mock("@/app/(panel)/tower/actions", () => actions);

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { TowerClient } from "@/components/tower/TowerClient";
import { RepositoryList } from "@/components/tower/RepositoryList";
import { RegisterRepositoryDialog } from "@/components/tower/RegisterRepositoryDialog";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const ID1 = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e71";
const ID2 = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e72";
const T1 = "twr_aaaaaaaaaaaa.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const T2 = "twr_bbbbbbbbbbbb.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

function summary(over: Partial<RepositorySummary> = {}): RepositorySummary {
  return {
    full_name: "acme/console",
    prd_count: 0,
    open_issue_count: 0,
    issue_count: 0,
    last_accepted_at: "2026-11-30T06:00:00.000Z",
    last_received_at: "2026-11-30T06:00:00.000Z",
    last_push_outcome: "accepted",
    rejected_since: null,
    held_events: 0,
    has_open_work: false,
    stale: false,
    stale_threshold_hours: 24,
    threshold_source: "default",
    pushes_last_day: { accepted: 3, rejected: 1 },
    ...over,
  };
}

const noop = () => {};
const listProps = {
  origin: "https://panel.example.com",
  nowMs: NOW,
  onRotate: noop,
  onRevoke: noop,
  onRemove: noop,
  onSaveThreshold: async () => ({ ok: true as const }),
};

function article(name: string) {
  return screen.getByRole("article", { name });
}

beforeEach(() => {
  for (const f of Object.values(actions)) f.mockReset();
  refresh.mockReset();
});

describe("RepositoryList (TC-226-03, -04, -14)", () => {
  it("TC-226-03: shows name, last reported, outcome, last-day counts and held events", () => {
    render(
      <RepositoryList
        {...listProps}
        repositories={[
          { id: ID1, summary: summary() },
          {
            id: ID2,
            summary: summary({
              full_name: "acme/other",
              last_push_outcome: "duplicate",
              pushes_last_day: { accepted: 0, rejected: 7 },
              held_events: 2,
            }),
          },
        ]}
      />,
    );
    const a = article("acme/console");
    expect(within(a).getByTestId("last-reported")).toHaveTextContent("6h ago");
    expect(within(a).getByTestId("last-reported")).toHaveAttribute(
      "title",
      "2026-11-30T06:00:00.000Z",
    );
    expect(within(a).getByTestId("last-outcome")).toHaveTextContent("accepted");
    expect(within(a).getByTestId("pushes-last-day")).toHaveTextContent("3 accepted · 1 rejected");
    expect(within(a).getByTestId("held-events")).toHaveTextContent("0");
    const b = article("acme/other");
    expect(within(b).getByTestId("last-outcome")).toHaveTextContent("duplicate");
    expect(within(b).getByTestId("pushes-last-day")).toHaveTextContent("0 accepted · 7 rejected");
    expect(within(b).getByTestId("held-events")).toHaveTextContent("2");
  });

  it("TC-226-04: no time and no outcome for a repository that never pushed; markup stays text", () => {
    const evil = "acme/<img src=x onerror=alert(1)>";
    const { container } = render(
      <RepositoryList
        {...listProps}
        repositories={[
          {
            id: ID1,
            summary: summary({
              full_name: evil,
              last_accepted_at: null,
              last_received_at: null,
              last_push_outcome: null,
              pushes_last_day: { accepted: 0, rejected: 0 },
            }),
          },
        ]}
      />,
    );
    const a = article(evil);
    expect(within(a).queryByTestId("last-reported")).toBeNull();
    expect(within(a).queryByTestId("last-outcome")).toBeNull();
    expect(a.textContent).not.toMatch(/1970/);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getAllByText(evil, { exact: false }).length).toBeGreaterThan(0);
  });

  it("TC-226-14: 'pushes rejected since' only when rejected_since is set", () => {
    render(
      <RepositoryList
        {...listProps}
        repositories={[
          {
            id: ID1,
            summary: summary({
              last_push_outcome: "rejected",
              rejected_since: "2026-11-30T10:00:00.000Z",
              held_events: 4,
            }),
          },
          { id: ID2, summary: summary({ full_name: "acme/other" }) },
        ]}
      />,
    );
    const a = article("acme/console");
    expect(within(a).getByText(/pushes rejected since/i)).toBeInTheDocument();
    expect(within(a).getByTestId("rejected-since")).toHaveTextContent("2h ago");
    expect(within(a).getByTestId("held-events")).toHaveTextContent("4");
    const b = article("acme/other");
    expect(within(b).queryByText(/pushes rejected since/i)).toBeNull();
    expect(within(b).getByTestId("held-events")).toHaveTextContent("0");
  });

  it("shows the threshold in effect and its source", () => {
    render(
      <RepositoryList
        {...listProps}
        repositories={[
          { id: ID1, summary: summary() },
          {
            id: ID2,
            summary: summary({
              full_name: "acme/other",
              stale_threshold_hours: 48,
              threshold_source: "repository",
            }),
          },
        ]}
      />,
    );
    expect(within(article("acme/console")).getByTestId("threshold-in-effect")).toHaveTextContent(
      "24 hours, default",
    );
    expect(within(article("acme/other")).getByTestId("threshold-in-effect")).toHaveTextContent(
      "48 hours, this repository",
    );
  });
});

describe("Empty states (TC-226-11, -12)", () => {
  it("TC-226-11: no repository — the next CLI step, and no next-wave note (A-62)", () => {
    render(<TowerClient repositories={[]} origin="https://panel.example.com" nowMs={NOW} />);
    const empty = screen.getByTestId("tower-empty");
    expect(empty).toHaveTextContent(/register a repository/i);
    expect(empty).toHaveTextContent(towerLoginLine("https://panel.example.com", "<token>"));
    expect(empty).toHaveTextContent("dev-tasks tower sync");
    // A-62 (S-230): the hierarchy has arrived, so Wave A's placeholder note is gone.
    expect(screen.queryByText(/arrives with the next wave/i)).toBeNull();
  });

  it("TC-226-11: a repository that never pushed — the next CLI step in its row", () => {
    render(
      <TowerClient
        repositories={[
          {
            id: ID1,
            summary: summary({
              last_accepted_at: null,
              last_received_at: null,
              last_push_outcome: null,
            }),
          },
        ]}
        origin="https://panel.example.com"
        nowMs={NOW}
      />,
    );
    const a = article("acme/console");
    expect(within(a).getByText(/no accepted push yet/i)).toBeInTheDocument();
    expect(a).toHaveTextContent(towerLoginLine("https://panel.example.com", "<token>"));
    expect(a).toHaveTextContent("dev-tasks tower sync");
    // A-62 (S-230): the hierarchy has arrived, so Wave A's placeholder note is gone.
    expect(screen.queryByText(/arrives with the next wave/i)).toBeNull();
  });

  it("TC-226-12: a repository with an accepted push has no empty state and is not stale", () => {
    render(
      <TowerClient
        repositories={[{ id: ID1, summary: summary() }]}
        origin="https://panel.example.com"
        nowMs={NOW}
      />,
    );
    const a = article("acme/console");
    expect(within(a).queryByText(/no accepted push yet/i)).toBeNull();
    expect(within(a).queryByText(/^stale$/i)).toBeNull();
    expect(screen.queryByTestId("tower-empty")).toBeNull();
  });

  it("marks a stale repository", () => {
    render(
      <TowerClient
        repositories={[{ id: ID1, summary: summary({ stale: true, has_open_work: true }) }]}
        origin=""
        nowMs={NOW}
      />,
    );
    expect(within(article("acme/console")).getByText(/^stale$/i)).toBeInTheDocument();
  });
});

describe("RegisterRepositoryDialog (TC-226-06)", () => {
  function setup(onSubmit: ReturnType<typeof vi.fn>) {
    const onRegistered = vi.fn();
    const onClose = vi.fn();
    render(
      <RegisterRepositoryDialog
        onClose={onClose}
        onSubmit={onSubmit}
        onRegistered={onRegistered}
      />,
    );
    const input = screen.getByLabelText(/^repository$/i);
    const submit = screen.getByRole("button", { name: /^register$/i });
    return { input, submit, onRegistered, onClose };
  }

  it("ok hands the result to the reveal", async () => {
    const ok = { ok: true, repositoryId: ID1, fullName: "llipe/riel", token: T1 };
    const onSubmit = vi.fn().mockResolvedValue(ok);
    const { input, submit, onRegistered } = setup(onSubmit);
    fireEvent.change(input, { target: { value: "llipe/riel" } });
    fireEvent.click(submit);
    await waitFor(() => expect(onRegistered).toHaveBeenCalledWith(ok));
    expect(onSubmit).toHaveBeenCalledWith("llipe/riel");
  });

  it.each([
    ["already_registered", /already registered/i],
    ["invalid_name", /invalid name/i],
    ["rollback_failed", /remove it/i],
    ["database_error", /could not register/i],
  ])("%s shows its own message and no reveal", async (code, message) => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: false, code, message: "server text" });
    const { input, submit, onRegistered } = setup(onSubmit);
    fireEvent.change(input, { target: { value: "llipe/riel" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(onRegistered).not.toHaveBeenCalled();
  });

  it("shows an uppercase name normalized, and submits the normalized name", async () => {
    const onSubmit = vi
      .fn()
      .mockResolvedValue({ ok: true, repositoryId: ID1, fullName: "llipe/riel", token: T1 });
    const { input, submit } = setup(onSubmit);
    fireEvent.change(input, { target: { value: "Llipe/Riel" } });
    expect(screen.getByText("Registers as llipe/riel")).toBeInTheDocument();
    fireEvent.click(submit);
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("llipe/riel"));
  });

  it("an invalid name is refused before the action is called", async () => {
    const onSubmit = vi.fn();
    const { input, submit } = setup(onSubmit);
    fireEvent.change(input, { target: { value: "a b/c" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid name/i);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("a double submit calls the action once (D-51)", async () => {
    let resolve!: (v: unknown) => void;
    const onSubmit = vi.fn(() => new Promise((r) => (resolve = r)));
    const { input, submit } = setup(onSubmit);
    fireEvent.change(input, { target: { value: "llipe/riel" } });
    fireEvent.click(submit);
    fireEvent.click(submit);
    fireEvent.submit(input.closest("form")!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    await act(async () => resolve({ ok: false, code: "already_registered", message: "x" }));
  });
});

describe("TowerClient — register, reveal once, rotate, revoke, remove", () => {
  const one = [{ id: ID1, summary: summary() }];

  async function registerVia(name: string, token: string) {
    actions.registerTowerRepository.mockResolvedValue({
      ok: true,
      repositoryId: ID1,
      fullName: name,
      token,
    });
    fireEvent.click(screen.getAllByRole("button", { name: /^register repository$/i })[0]!);
    fireEvent.change(screen.getByLabelText(/^repository$/i), { target: { value: name } });
    fireEvent.click(screen.getByRole("button", { name: /^register$/i }));
    return screen.findByRole("dialog", { name: /copy the tower token/i });
  }

  it("register reveals the token once with the CLI line; closing drops it", async () => {
    render(<TowerClient repositories={[]} origin="https://panel.example.com" nowMs={NOW} />);
    const reveal = await registerVia("llipe/riel", T1);
    expect(within(reveal).getByLabelText(/^token$/i)).toHaveValue(T1);
    expect(within(reveal).getByLabelText(/^cli line$/i)).toHaveValue(
      `dev-tasks tower login --url https://panel.example.com --token ${T1}`,
    );
    expect(reveal).toHaveTextContent("llipe/riel");
    expect(refresh).toHaveBeenCalled();
    fireEvent.click(within(reveal).getByRole("button", { name: /i.ve stored it/i }));
    expect(screen.queryByRole("dialog", { name: /copy the tower token/i })).toBeNull();
    expect(document.body.innerHTML).not.toContain(T1);
  });

  it("the reveal has no Escape close", async () => {
    render(<TowerClient repositories={[]} origin="" nowMs={NOW} />);
    const reveal = await registerVia("llipe/riel", T1);
    fireEvent.keyDown(reveal, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: /copy the tower token/i })).toBeInTheDocument();
  });

  it("TC-226-07: rotate, revoke and remove each run once, only after confirmation", async () => {
    actions.rotateTowerToken.mockResolvedValue({ ok: true, token: T2 });
    actions.revokeTowerToken.mockResolvedValue({ ok: true });
    actions.removeTowerRepository.mockResolvedValue({ ok: true });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);

    fireEvent.click(screen.getByRole("button", { name: "Rotate token for acme/console" }));
    expect(actions.rotateTowerToken).not.toHaveBeenCalled();
    const rot = screen.getByRole("alertdialog", { name: /^rotate token$/i });
    fireEvent.click(within(rot).getByRole("button", { name: /^rotate token$/i }));
    const reveal = await screen.findByRole("dialog", { name: /copy the tower token/i });
    expect(actions.rotateTowerToken).toHaveBeenCalledTimes(1);
    expect(actions.rotateTowerToken).toHaveBeenCalledWith(ID1);
    expect(within(reveal).getByLabelText(/^token$/i)).toHaveValue(T2);
    fireEvent.click(within(reveal).getByRole("button", { name: /i.ve stored it/i }));
    expect(document.body.innerHTML).not.toContain(T2);

    fireEvent.click(screen.getByRole("button", { name: "Revoke token for acme/console" }));
    expect(actions.revokeTowerToken).not.toHaveBeenCalled();
    const rev = screen.getByRole("alertdialog", { name: /^revoke token$/i });
    fireEvent.click(within(rev).getByRole("button", { name: /^revoke token$/i }));
    await waitFor(() => expect(actions.revokeTowerToken).toHaveBeenCalledTimes(1));
    expect(actions.revokeTowerToken).toHaveBeenCalledWith(ID1);
    expect(await screen.findByRole("status")).toHaveTextContent(/revoked/i);

    fireEvent.click(screen.getByRole("button", { name: "Remove acme/console" }));
    expect(actions.removeTowerRepository).not.toHaveBeenCalled();
    const rem = screen.getByRole("alertdialog", { name: /^remove repository$/i });
    expect(rem).toHaveTextContent("acme/console");
    expect(rem).toHaveTextContent(/its token/i);
    expect(rem).toHaveTextContent(/reported data/i);
    fireEvent.click(within(rem).getByRole("button", { name: /^remove repository$/i }));
    await waitFor(() => expect(actions.removeTowerRepository).toHaveBeenCalledTimes(1));
    expect(actions.removeTowerRepository).toHaveBeenCalledWith(ID1);
  });

  it("TC-226-08: cancelling each confirmation calls nothing", () => {
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    for (const [button, dialog] of [
      ["Rotate token for acme/console", /^rotate token$/i],
      ["Revoke token for acme/console", /^revoke token$/i],
      ["Remove acme/console", /^remove repository$/i],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: button }));
      const dlg = screen.getByRole("alertdialog", { name: dialog });
      fireEvent.click(within(dlg).getByRole("button", { name: /^cancel$/i }));
      expect(screen.queryByRole("alertdialog")).toBeNull();
    }
    // Escape cancels too.
    fireEvent.click(screen.getByRole("button", { name: "Remove acme/console" }));
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(actions.rotateTowerToken).not.toHaveBeenCalled();
    expect(actions.revokeTowerToken).not.toHaveBeenCalled();
    expect(actions.removeTowerRepository).not.toHaveBeenCalled();
  });

  it("TC-226-15: while a reveal is open, rotate is unreachable (inert background, focus trapped)", async () => {
    // D-51 ("rotate while a reveal is open closes it first") is unreachable by
    // design: the reveal is a true modal. The background is inert, and Tab and
    // Shift+Tab cycle inside the dialog, so no keyboard or pointer path reaches
    // the row's rotate control while a token is on screen.
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const reveal = await registerVia("llipe/riel", T1);
    const rotate = screen.getByRole("button", { name: "Rotate token for acme/console" });
    expect(rotate.closest("[inert]")).not.toBeNull();
    expect(
      screen.getAllByRole("button", { name: /^register repository$/i })[0]!.closest("[inert]"),
    ).not.toBeNull();
    expect(reveal.closest("[inert]")).toBeNull();
    expect(reveal.contains(document.activeElement)).toBe(true);
    cycleTabs(reveal, 12);
    expect(document.activeElement).not.toBe(rotate);
    expect(actions.rotateTowerToken).not.toHaveBeenCalled();
  });

  it("D-51 defense in depth: a click forced onto the inert rotate control still closes the reveal first", async () => {
    actions.rotateTowerToken.mockResolvedValue({ ok: true, token: T2 });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    await registerVia("llipe/riel", T1);
    fireEvent.click(screen.getByRole("button", { name: "Rotate token for acme/console" }));
    expect(screen.queryByRole("dialog", { name: /copy the tower token/i })).toBeNull();
    expect(document.body.innerHTML).not.toContain(T1);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: /^rotate token$/i }),
    );
    const reveal = await screen.findByRole("dialog", { name: /copy the tower token/i });
    expect(within(reveal).getByLabelText(/^token$/i)).toHaveValue(T2);
    expect(document.body.innerHTML).not.toContain(T1);
  });

  it.each([
    ["conflict", /old token is still active/i],
    ["not_found", /no longer registered/i],
    ["database_error", /could not rotate/i],
  ])("a failed rotate (%s) shows its message and no reveal", async (code, message) => {
    actions.rotateTowerToken.mockResolvedValue({ ok: false, code, message: "server text" });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    fireEvent.click(screen.getByRole("button", { name: "Rotate token for acme/console" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: /^rotate token$/i }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.queryByRole("dialog", { name: /copy the tower token/i })).toBeNull();
  });
});

describe("RepositorySettings — the threshold field (TC-226-09, -10 through the UI)", () => {
  const one = [{ id: ID1, summary: summary() }];

  it("saves a number, and 'Use default' submits null", async () => {
    actions.setTowerStaleThreshold.mockResolvedValue({ ok: true });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const a = article("acme/console");
    fireEvent.change(within(a).getByLabelText(/stale after/i), { target: { value: "48" } });
    fireEvent.click(within(a).getByRole("button", { name: /^save threshold$/i }));
    await waitFor(() => expect(actions.setTowerStaleThreshold).toHaveBeenCalledWith(ID1, 48));
    fireEvent.click(within(a).getByRole("button", { name: /^use default$/i }));
    await waitFor(() => expect(actions.setTowerStaleThreshold).toHaveBeenCalledWith(ID1, null));
    expect(refresh).toHaveBeenCalled();
  });

  it.each(["0", "721", "1.5", "abc"])("%j shows an error and submits nothing", async (v) => {
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const a = article("acme/console");
    fireEvent.change(within(a).getByLabelText(/stale after/i), { target: { value: v } });
    fireEvent.click(within(a).getByRole("button", { name: /^save threshold$/i }));
    expect(await within(a).findByRole("alert")).toHaveTextContent(/1 to 720/);
    expect(actions.setTowerStaleThreshold).not.toHaveBeenCalled();
  });

  it("a server failure on save is shown in the row", async () => {
    actions.setTowerStaleThreshold.mockResolvedValue({
      ok: false,
      code: "not_found",
      message: "x",
    });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const a = article("acme/console");
    fireEvent.change(within(a).getByLabelText(/stale after/i), { target: { value: "12" } });
    fireEvent.click(within(a).getByRole("button", { name: /^save threshold$/i }));
    expect(await within(a).findByRole("alert")).toHaveTextContent(/no longer registered/i);
  });
});

/** The focusable controls of a dialog, in DOM order (what the trap cycles over). */
function focusables(dialog: HTMLElement): HTMLElement[] {
  return Array.from(
    dialog.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), a[href]"),
  );
}

/**
 * Press Tab `n` times, and Shift+Tab `n` times, from the focused element. jsdom
 * has no native tab order, so between the edges focus is moved to the next
 * control by hand; at the edges the trap's own handler must wrap it.
 */
function cycleTabs(dialog: HTMLElement, n: number) {
  for (const shift of [false, true]) {
    for (let i = 0; i < n; i++) {
      const list = focusables(dialog);
      const at = list.indexOf(document.activeElement as HTMLElement);
      const edge = shift ? at <= 0 : at === list.length - 1;
      fireEvent.keyDown(document.activeElement ?? dialog, { key: "Tab", shiftKey: shift });
      if (!edge) list[at + (shift ? -1 : 1)]!.focus();
      expect(dialog.contains(document.activeElement)).toBe(true);
    }
  }
}

describe("Tower dialogs are modal: focus trap, inert background, focus restore", () => {
  const one = [{ id: ID1, summary: summary() }];

  it("the reveal wraps Tab at its last control and Shift+Tab at its first", async () => {
    actions.registerTowerRepository.mockResolvedValue({
      ok: true,
      repositoryId: ID1,
      fullName: "llipe/riel",
      token: T1,
    });
    render(<TowerClient repositories={[]} origin="" nowMs={NOW} />);
    fireEvent.click(screen.getAllByRole("button", { name: /^register repository$/i })[0]!);
    fireEvent.change(screen.getByLabelText(/^repository$/i), { target: { value: "llipe/riel" } });
    fireEvent.click(screen.getByRole("button", { name: /^register$/i }));
    const reveal = await screen.findByRole("dialog", { name: /copy the tower token/i });
    expect(document.activeElement).toBe(within(reveal).getByLabelText(/^cli line$/i));
    const list = focusables(reveal);
    list[list.length - 1]!.focus();
    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    expect(document.activeElement).toBe(list[0]);
    fireEvent.keyDown(document.activeElement!, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(list[list.length - 1]);
    // Escape does not close it; only its button does.
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: /copy the tower token/i })).toBeInTheDocument();
  });

  it("the confirmation traps focus, makes the page inert, and restores focus to its trigger", () => {
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const remove = screen.getByRole("button", { name: "Remove acme/console" });
    remove.focus();
    fireEvent.click(remove);
    const dlg = screen.getByRole("alertdialog", { name: /^remove repository$/i });
    expect(document.activeElement).toBe(within(dlg).getByRole("button", { name: /^cancel$/i }));
    expect(remove.closest("[inert]")).not.toBeNull();
    cycleTabs(dlg, 5);
    fireEvent.keyDown(dlg, { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(remove.closest("[inert]")).toBeNull();
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.activeElement).toBe(remove);
  });

  it("after rotate, closing the new token's reveal returns focus to the rotate control", async () => {
    actions.rotateTowerToken.mockResolvedValue({ ok: true, token: T2 });
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const rotate = screen.getByRole("button", { name: "Rotate token for acme/console" });
    rotate.focus();
    fireEvent.click(rotate);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: /^rotate token$/i }),
    );
    const reveal = await screen.findByRole("dialog", { name: /copy the tower token/i });
    expect(rotate.closest("[inert]")).not.toBeNull();
    fireEvent.click(within(reveal).getByRole("button", { name: /i.ve stored it/i }));
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.activeElement).toBe(rotate);
  });

  it("the register dialog traps focus too and restores it on cancel", () => {
    render(<TowerClient repositories={one} origin="" nowMs={NOW} />);
    const open = screen.getAllByRole("button", { name: /^register repository$/i })[0]!;
    open.focus();
    fireEvent.click(open);
    const dlg = screen.getByRole("dialog", { name: /^register repository$/i });
    expect(document.activeElement).toBe(within(dlg).getByLabelText(/^repository$/i));
    expect(open.closest("[inert]")).not.toBeNull();
    cycleTabs(dlg, 4);
    fireEvent.click(within(dlg).getByRole("button", { name: /^cancel$/i }));
    expect(document.querySelectorAll("[inert]")).toHaveLength(0);
    expect(document.activeElement).toBe(open);
  });
});
