"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/Button";
import { KLabel } from "@/components/KLabel";
import { NewScheduleIcon } from "@/components/icons";
import {
  hideTowerItem,
  registerTowerRepository,
  removeTowerRepository,
  revokeTowerToken,
  rotateTowerToken,
  setTowerStaleThreshold,
  unhideTowerItem,
} from "@/app/(panel)/tower/actions";
import type { TowerHideTarget } from "@/lib/domain/tower-hide";
import type { TowerTreeView } from "@/lib/tower/page-data";
import type {
  RepositoryListBody,
  RepositorySummary,
  RepositoryTreeBody,
  TowerScope,
} from "@/lib/tower/read";
import {
  TOKEN_PLACEHOLDER,
  TOWER_LIVE_PAUSED,
  TOWER_SESSION_ENDED,
  towerErrorMessage,
  towerHideErrorMessage,
  towerLoginLine,
  towerRefreshErrorMessage,
  towerShowsStale,
  towerTreeErrorMessage,
  type TowerRepositoryView,
} from "@/lib/tower/ui";
import {
  parseTowerUrlState,
  serializeTowerUrlState,
  towerRowId,
  towerScopeOf,
  towerTreeUrl,
  type TowerUrlState,
} from "@/lib/tower/url-state";

import { TOWER_LIST_REREAD_MS, towerStaleCheckDelayMs } from "@/lib/tower/live";

import { RegisterRepositoryDialog } from "./RegisterRepositoryDialog";
import type { TowerRefreshError, TowerTreeState } from "./RepositoryBlock";
import { RepositoryList } from "./RepositoryList";
import { TokenReveal } from "./TokenReveal";
import { useModalFocus } from "./useModalFocus";
import { useTowerClock } from "./useTowerClock";
import { useTowerLive } from "./useTowerLive";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — the client controller for `/tower` (spec §10.2, D-30). Owns
 * the register dialog, the rotate/revoke/remove confirmations, the result
 * banners and the show-once token. Every mutation ends in `router.refresh()`:
 * the server re-reads the list, with no optimistic edits.
 *
 * The plain token returned by register or rotate is held in `reveal` state
 * only while the reveal dialog is open (D-11). Dismissing sets it to null.
 * Asking to rotate while a reveal is open closes the reveal first (D-51), so
 * two tokens are never on screen and the earlier one is gone from the DOM.
 *
 * S-230 (issue 498) adds the hierarchy (spec §10.3):
 *  - which rows are open and which repositories show hidden items live in the
 *    URL (S-230-AC-7, D-85), written with `history.replaceState`, so a
 *    reload, a history move or a shared link opens the same tree. The state
 *    is read from the address bar, which is what a back navigation restores;
 *    on the first load it equals what the server parsed (`urlState`);
 *  - the server renders the trees of the repositories the URL opens
 *    (`trees`, D-27); a block collapsed at load fetches its tree from the
 *    tree endpoint once, when first expanded, and again only when its "show
 *    hidden" changes, after a hide, or on Retry;
 *  - hide and unhide (D-85): no confirmation; the action runs once, then the
 *    repository's tree is read again. A failure shows the alert banner.
 *
 * S-233 (issue 501): each repository's scope, Recent or Everything, lives in
 * the URL beside the open rows and "show hidden" (S-233-AC-3); the server
 * renders an open tree with it. A tree is held with the scope and "show
 * hidden" it was read with, so changing either reads that one expanded tree
 * again (a collapsed one waits until it is expanded), and every read, live
 * reads included, uses the repository's current scope (S-233-AC-5). The
 * header's "N repositories · M stale" is drawn here from the page's list, so a
 * live read that changes a summary changes it too (S-232 DR-4), counted with
 * the pill's rule (`towerShowsStale`). After a scope change the tree read
 * with the previous scope is not shown: the block shows the loading state,
 * or the error, until the new scope's tree arrives.
 *
 * S-233 fix round, DR-1: a quiet page still sees a repository go stale. The
 * page never decides staleness; it reads the list again (`catchUp`) one
 * second after the earliest threshold crossing the summaries allow
 * (`towerStaleCheckDelayMs`), rescheduled whenever the list changes, and
 * every 10 minutes whatever happens, so a threshold edited elsewhere shows.
 * Both timers stop on unmount and once the page is signed out, and do not
 * run in a browser with no EventSource.
 *
 * S-231 (issue 499): one clock for the page (`useTowerClock`), starting at the
 * server's `nowMs` so the first render hydrates, then following the browser's
 * time. Elapsed and waiting tick from it with no refetch (FR-30).
 *
 * S-232 (issue 500): live updates (spec §9, D-24, D-84, D-86) through
 * `useTowerLive`. A signal names repositories; once per one-second window the
 * page reads the list endpoint once (every block's header) and the tree of
 * each named repository that is expanded, through the same `fetchTree` with
 * its in-flight de-duplication and fresh follow-up (S-230 DR-6). A collapsed
 * block updates its header only. A name not on the page that the list
 * returns is a repository registered after load: the server list is
 * refreshed (`router.refresh()`), so it arrives collapsed with its id. While
 * the stream is down the page says "live updates paused" and every 30 s
 * reads the list and the expanded trees whose summary changed (D-84). A
 * failed live read keeps the last good data and marks the block with the
 * error and its time (S-232-AC-5); a 401 shows a sign-in message (D-86). The
 * page clock is untouched by all of this.
 *
 * Imported only by the static `app/(panel)/tower/page.tsx` (S-220 verifier
 * D-4): the tower actions must never sit in the shared layout's or a
 * dynamic-segment page's worker.
 */
export interface TowerClientProps {
  repositories: TowerRepositoryView[];
  origin: string;
  nowMs: number;
  /** The URL state the server parsed (row ids and repository names). */
  urlState?: { open: string[]; showHidden: string[]; scopeAll?: string[] };
  /** The trees the server read, by `full_name`. */
  trees?: Record<string, TowerTreeView>;
}

type Reveal = { fullName: string; token: string; rotated: boolean };
type Confirming = { kind: "rotate" | "revoke" | "remove"; repository: TowerRepositoryView };
/** A repository's tree as held here: the last good one, and the last failure. */
type Entry = { view?: TowerTreeView; error?: string };
/** A failed live read of a repository: its list (header) or its tree. */
type RefreshError = TowerRefreshError & { kind: "list" | "tree" };

const LIST_URL = "/api/tower/repositories";
const READ_INIT: RequestInit = { cache: "no-store", headers: { accept: "application/json" } };

function isListBody(body: unknown): body is RepositoryListBody {
  const b = body as Partial<RepositoryListBody> | null;
  return (
    typeof b === "object" &&
    b !== null &&
    b.read_contract_version === 1 &&
    Array.isArray(b.repositories) &&
    b.repositories.every(
      (r) => typeof r === "object" && r !== null && typeof r.full_name === "string",
    )
  );
}

function without<T>(map: Record<string, T>, names: Iterable<string>): Record<string, T> {
  let next = map;
  for (const name of names) {
    if (!(name in next)) continue;
    if (next === map) next = { ...map };
    delete next[name];
  }
  return next;
}

const NO_TREES: Record<string, TowerTreeView> = {};

function initialUrlState(fromServer: TowerClientProps["urlState"]): TowerUrlState {
  if (typeof window !== "undefined") {
    return parseTowerUrlState(new URLSearchParams(window.location.search));
  }
  return {
    open: new Set(fromServer?.open ?? []),
    showHidden: new Set(fromServer?.showHidden ?? []),
    scopeAll: new Set(fromServer?.scopeAll ?? []),
  };
}

/** The tree `view` was read with the repository's current "show hidden" and scope. */
function viewMatches(view: TowerTreeView, url: TowerUrlState, name: string): boolean {
  return (
    view.showHidden === url.showHidden.has(name) &&
    (view.scope ?? "recent") === towerScopeOf(url, name)
  );
}

function writeUrl(state: TowerUrlState): void {
  const q = serializeTowerUrlState(state, new URLSearchParams(window.location.search));
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${q ? `?${q}` : ""}${window.location.hash}`,
  );
}

function isTreeBody(body: unknown, name: string): body is RepositoryTreeBody {
  const b = body as Partial<RepositoryTreeBody> | null;
  return (
    typeof b === "object" &&
    b !== null &&
    b.read_contract_version === 1 &&
    typeof b.repository === "object" &&
    b.repository !== null &&
    b.repository.full_name === name &&
    Array.isArray(b.repository.prds) &&
    Array.isArray(b.repository.no_prd_issues)
  );
}

export function TowerClient({
  repositories,
  origin,
  nowMs,
  urlState,
  trees = NO_TREES,
}: TowerClientProps) {
  const router = useRouter();
  // S-231: the page's one clock; every time on the page reads from it (FR-30).
  const clockMs = useTowerClock(nowMs);
  const [url, setUrl] = useState<TowerUrlState>(() => initialUrlState(urlState));
  const [entries, setEntries] = useState<Record<string, Entry>>(() =>
    Object.fromEntries(Object.entries(trees).map(([name, view]) => [name, { view }])),
  );
  // A server refresh (after a Wave A action) brings new trees: take each one
  // whose "show hidden" and scope still match the page's.
  const [served, setServed] = useState(trees);
  if (served !== trees) {
    setServed(trees);
    setEntries((prev) => {
      const next = { ...prev };
      for (const [name, view] of Object.entries(trees)) {
        if (viewMatches(view, url, name)) next[name] = { view };
      }
      return next;
    });
  }
  // S-232: the summaries read live since the server last rendered the list.
  const [overrides, setOverrides] = useState<Record<string, RepositorySummary>>({});
  const [servedRepositories, setServedRepositories] = useState(repositories);
  if (servedRepositories !== repositories) {
    setServedRepositories(repositories);
    setOverrides({});
  }
  const views = useMemo(
    () =>
      repositories.map((r) => {
        const s = overrides[r.summary.full_name];
        return s ? { ...r, summary: s } : r;
      }),
    [repositories, overrides],
  );
  const [refreshErrors, setRefreshErrors] = useState<Record<string, RefreshError>>({});
  // Sticky: once a read answers 401 the page is signed out until it is
  // reloaded after signing in (DR-6); a read already in flight that answers
  // 200 does not undo it.
  const [sessionEnded, setSessionEnded] = useState(false);
  const inflight = useRef(new Map<string, Promise<void>>());
  const followUp = useRef(new Map<string, Promise<void>>());
  const latest = useRef(new Map<string, number>());
  const [registering, setRegistering] = useState(false);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /**
   * Read one repository's tree from the tree endpoint. State changes only when
   * it answers. A read of the same tree already in flight is reused, unless
   * `fresh`: a caller that has just written (hide, unhide) needs an answer
   * newer than its write, so the running read's answer is discarded and the
   * tree is read once more after it settles (DR-6). Concurrent fresh callers
   * share that one follow-up read.
   *
   * A `live` read (S-232) that fails keeps the tree and marks the block with
   * the error and its time instead of replacing the tree with an error.
   */
  const fetchTree = useCallback(function read(
    name: string,
    showHidden: boolean,
    scope: TowerScope,
    fresh = false,
    live = false,
  ): Promise<void> {
    const key = `${name}|${showHidden}|${scope}`;
    const running = inflight.current.get(key);
    if (running !== undefined) {
      if (!fresh) return running;
      latest.current.set(name, (latest.current.get(name) ?? 0) + 1);
      let follow = followUp.current.get(key);
      if (follow === undefined) {
        follow = running.then(() => {
          followUp.current.delete(key);
          return read(name, showHidden, scope, false, live);
        });
        followUp.current.set(key, follow);
      }
      return follow;
    }
    const n = (latest.current.get(name) ?? 0) + 1;
    latest.current.set(name, n);
    const p = (async () => {
      let next: Entry;
      let status = 0;
      try {
        const res = await fetch(towerTreeUrl(name, showHidden, scope), READ_INIT);
        status = res.ok ? 0 : res.status;
        const body: unknown = res.ok ? await res.json() : null;
        next = isTreeBody(body, name)
          ? { view: { tree: body.repository, showHidden, scope } }
          : { error: towerTreeErrorMessage(status) };
      } catch {
        next = { error: towerTreeErrorMessage(0) };
      } finally {
        inflight.current.delete(key);
      }
      if (latest.current.get(name) !== n) return;
      if (next.view) {
        setEntries((prev) => ({ ...prev, [name]: next }));
        setRefreshErrors((prev) => without(prev, [name]));
        return;
      }
      if (status === 401) setSessionEnded(true);
      if (live) {
        const message = towerRefreshErrorMessage(status);
        setRefreshErrors((prev) => ({
          ...prev,
          [name]: { message, at: Date.now(), kind: "tree" },
        }));
        return;
      }
      setEntries((prev) => ({
        ...prev,
        [name]: { view: prev[name]?.view, error: next.error },
      }));
    })();
    inflight.current.set(key, p);
    return p;
  }, []);

  // An open repository with no tree, or with a tree for the other "show
  // hidden" or scope, is read. Failures wait for Retry.
  useEffect(() => {
    for (const r of views) {
      const name = r.summary.full_name;
      if (r.summary.last_accepted_at === null) continue;
      if (!url.open.has(towerRowId({ kind: "repository", repository: name }))) continue;
      const e = entries[name];
      if (e?.error !== undefined) continue;
      if (e?.view === undefined || !viewMatches(e.view, url, name))
        void fetchTree(name, url.showHidden.has(name), towerScopeOf(url, name));
    }
  }, [views, url, entries, fetchTree]);

  // -------------------------------------------------------------------------
  // S-232: live updates. The handlers run outside render, so they read the
  // page's current state from a ref.
  // -------------------------------------------------------------------------
  const current = useRef({ views, url, entries });
  useEffect(() => {
    current.current = { views, url, entries };
  });

  /** Expanded, and its tree read at least once: a live read refetches it. */
  const expandedWithTree = useCallback((name: string): boolean => {
    const { views: vs, url: u, entries: es } = current.current;
    const v = vs.find((r) => r.summary.full_name === name);
    return (
      v !== undefined &&
      v.summary.last_accepted_at !== null &&
      u.open.has(towerRowId({ kind: "repository", repository: name })) &&
      es[name]?.view !== undefined
    );
  }, []);

  // S-233-AC-5: a live read uses the repository's current "show hidden" and scope.
  const refetchLive = useCallback(
    (name: string) => {
      const u = current.current.url;
      return fetchTree(name, u.showHidden.has(name), towerScopeOf(u, name), true, true);
    },
    [fetchTree],
  );

  /** The list endpoint's summaries, `unauthorized` on 401, or null on any failure. */
  const readList = useCallback(async (): Promise<RepositorySummary[] | "unauthorized" | null> => {
    let res: Response;
    try {
      res = await fetch(LIST_URL, READ_INIT);
    } catch {
      return null;
    }
    if (res.status === 401) {
      setSessionEnded(true);
      return "unauthorized";
    }
    if (!res.ok) return null;
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      return null;
    }
    if (!isListBody(body)) return null;
    return body.repositories;
  }, []);

  /**
   * Take the summaries of the repositories on the page; a name the page does
   * not know is a repository registered after load, so the server list is
   * refreshed (D-86, EC-51). Returns the summaries the page held before.
   */
  const applyList = useCallback(
    (list: RepositorySummary[]): Map<string, RepositorySummary> => {
      const before = new Map(current.current.views.map((v) => [v.summary.full_name, v.summary]));
      const known = list.filter((s) => before.has(s.full_name));
      setOverrides((prev) => {
        const next = { ...prev };
        for (const s of known) next[s.full_name] = s;
        return next;
      });
      setRefreshErrors((prev) =>
        without(
          prev,
          known.map((s) => s.full_name).filter((name) => prev[name]?.kind === "list"),
        ),
      );
      if (list.some((s) => !before.has(s.full_name))) router.refresh();
      return before;
    },
    [router],
  );

  /**
   * D-84: read the list once and refetch the expanded trees whose summary
   * changed. Each poll while paused, and once when the stream first opens
   * (DR-1), so a push between the server render and the subscription shows.
   * Nothing changed means no tree read (SC-13).
   */
  const catchUp = useCallback(() => {
    void readList().then((list) => {
      if (!Array.isArray(list)) return;
      const before = applyList(list);
      for (const s of list) {
        const was = before.get(s.full_name);
        if (was === undefined || JSON.stringify(was) === JSON.stringify(s)) continue;
        if (expandedWithTree(s.full_name)) void refetchLive(s.full_name);
      }
    });
  }, [readList, applyList, expandedWithTree, refetchLive]);

  // DR-6: once a read answers 401 the stream is closed and nothing polls or
  // retries; the page asks the user to sign in again.
  const liveState = useTowerLive(
    {
      onSignals: (names) => {
        const known = new Set(current.current.views.map((v) => v.summary.full_name));
        for (const name of names) if (expandedWithTree(name)) void refetchLive(name);
        void readList().then((list) => {
          if (Array.isArray(list)) {
            applyList(list);
            return;
          }
          if (list === "unauthorized") return;
          const at = Date.now();
          const marked = names.filter((name) => known.has(name) && !expandedWithTree(name));
          if (marked.length === 0) return;
          const message = towerRefreshErrorMessage(0);
          setRefreshErrors((prev) => {
            const next = { ...prev };
            for (const name of marked) next[name] = { message, at, kind: "list" };
            return next;
          });
        });
      },
      onPoll: () => catchUp(),
      onFirstOpen: () => catchUp(),
      onReopen: () => {
        for (const v of current.current.views) {
          if (expandedWithTree(v.summary.full_name)) void refetchLive(v.summary.full_name);
        }
        void readList().then((list) => {
          if (Array.isArray(list)) applyList(list);
        });
      },
    },
    !sessionEnded,
  );
  const liveView = sessionEnded ? "signed-out" : liveState;

  // DR-1: the timers call the latest catch-up through a ref, so a re-render
  // (the page clock ticks every 15 s) never restarts them.
  const catchUpRef = useRef(catchUp);
  useEffect(() => {
    catchUpRef.current = catchUp;
  });
  // Like the stream and the poll, they run only where live updates do: a
  // browser with no EventSource keeps the page as it was before S-232.
  const liveOn = liveState !== "off";
  useEffect(() => {
    if (sessionEnded || !liveOn) return;
    const id = setInterval(() => catchUpRef.current(), TOWER_LIST_REREAD_MS);
    return () => clearInterval(id);
  }, [sessionEnded, liveOn]);
  useEffect(() => {
    if (sessionEnded || !liveOn) return;
    const delay = towerStaleCheckDelayMs(
      views.map((v) => v.summary),
      Date.now(),
    );
    if (delay === null) return;
    const id = setTimeout(() => catchUpRef.current(), delay);
    return () => clearTimeout(id);
  }, [views, sessionEnded, liveOn]);

  function updateUrl(next: TowerUrlState) {
    setUrl(next);
    writeUrl(next);
  }

  function toggleRow(id: string, open: boolean) {
    const ids = new Set(url.open);
    if (open) ids.add(id);
    else ids.delete(id);
    updateUrl({ ...url, open: ids });
  }

  function setShowHidden(r: TowerRepositoryView, on: boolean) {
    const names = new Set(url.showHidden);
    if (on) names.add(r.summary.full_name);
    else names.delete(r.summary.full_name);
    updateUrl({ ...url, showHidden: names });
  }

  function setScope(r: TowerRepositoryView, scope: TowerScope) {
    const name = r.summary.full_name;
    const names = new Set(url.scopeAll ?? []);
    if (scope === "all") names.add(name);
    else names.delete(name);
    // A failure under the previous scope says nothing about this one: read again.
    setEntries((prev) =>
      prev[name]?.error === undefined ? prev : { ...prev, [name]: { view: prev[name]?.view } },
    );
    updateUrl({ ...url, scopeAll: names });
  }

  const retry = useCallback((r: TowerRepositoryView) => {
    const name = r.summary.full_name;
    setEntries((prev) => ({ ...prev, [name]: { view: prev[name]?.view } }));
  }, []);

  async function hide(r: TowerRepositoryView, target: TowerHideTarget, hidden: boolean) {
    setAlert(null);
    setNotice(null);
    setBusy(true);
    const name = r.summary.full_name;
    try {
      const res = hidden ? await hideTowerItem(r.id, target) : await unhideTowerItem(r.id, target);
      if (!res.ok) setAlert(towerHideErrorMessage(res.code, hidden));
      else await fetchTree(name, url.showHidden.has(name), towerScopeOf(url, name), true);
    } catch {
      setAlert(towerHideErrorMessage("database_error", hidden));
    } finally {
      setBusy(false);
    }
  }

  const treeStates: Record<string, TowerTreeState> = {};
  for (const r of views) {
    const name = r.summary.full_name;
    const e = entries[name];
    // DR-2: a tree read with another scope is never shown under this one.
    const view =
      e?.view !== undefined && (e.view.scope ?? "recent") === towerScopeOf(url, name)
        ? e.view
        : undefined;
    if (view) treeStates[name] = { status: "ready", view, error: e?.error };
    else if (e?.error !== undefined) treeStates[name] = { status: "error", message: e.error };
    else treeStates[name] = { status: "loading" };
  }

  const ask = useCallback((kind: Confirming["kind"], repository: TowerRepositoryView) => {
    // D-51: never two tokens on screen — an open reveal closes first.
    setReveal(null);
    setAlert(null);
    setNotice(null);
    setConfirming({ kind, repository });
  }, []);

  async function run(c: Confirming) {
    setConfirming(null);
    setBusy(true);
    const name = c.repository.summary.full_name;
    try {
      if (c.kind === "rotate") {
        const res = await rotateTowerToken(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "rotate"));
        else setReveal({ fullName: name, token: res.token, rotated: true });
      } else if (c.kind === "revoke") {
        const res = await revokeTowerToken(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "revoke"));
        else
          setNotice(
            `Token revoked for ${name}. Its pushes now return 401; rotate to issue a new token.`,
          );
      } else {
        const res = await removeTowerRepository(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "remove"));
        else setNotice(`${name} was removed.`);
      }
    } catch {
      setAlert(towerErrorMessage("database_error", c.kind));
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const registerButton = (
    <Button
      variant="primary"
      onClick={() => {
        setAlert(null);
        setNotice(null);
        setRegistering(true);
      }}
    >
      <NewScheduleIcon size={14} aria-hidden="true" /> Register repository
    </Button>
  );

  const staleCount = views.filter((r) => towerShowsStale(r.summary)).length;

  return (
    <>
      <p className={styles.pageStat} data-testid="tower-stat">
        {views.length} repositor{views.length === 1 ? "y" : "ies"} · {staleCount} stale
      </p>
      <div className={styles.actionsBar} data-tower-live={liveView}>
        {registerButton}
      </div>
      {sessionEnded && (
        <p className={styles.banner} role="alert">
          {TOWER_SESSION_ENDED}{" "}
          <a className={styles.bannerLink} href="/login">
            Sign in again
          </a>
        </p>
      )}
      {liveState === "paused" && !sessionEnded && (
        <p className={styles.paused} role="status" data-testid="tower-live-paused">
          {TOWER_LIVE_PAUSED}
        </p>
      )}
      {alert && (
        <p className={styles.banner} role="alert">
          {alert}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}

      {repositories.length === 0 ? (
        <div className={styles.empty} data-testid="tower-empty">
          <KLabel>Control Tower</KLabel>
          <p className={styles.emptyBody}>
            No repository reports here yet. Register a repository to get its token, then run these
            in a clone of it:
          </p>
          <code className={styles.code}>{towerLoginLine(origin, TOKEN_PLACEHOLDER)}</code>
          <code className={styles.code}>dev-tasks tower sync</code>
          {registerButton}
        </div>
      ) : (
        <RepositoryList
          repositories={views}
          origin={origin}
          nowMs={clockMs}
          open={url.open}
          onToggle={toggleRow}
          trees={treeStates}
          refreshErrors={refreshErrors}
          showHidden={url.showHidden}
          onShowHidden={setShowHidden}
          scopeAll={url.scopeAll}
          onScope={setScope}
          onRetry={retry}
          onHide={(r, target, hidden) => void hide(r, target, hidden)}
          busy={busy}
          onRotate={(r) => ask("rotate", r)}
          onRevoke={(r) => ask("revoke", r)}
          onRemove={(r) => ask("remove", r)}
          onSaveThreshold={async (r, hours) => {
            const res = await setTowerStaleThreshold(r.id, hours);
            if (res.ok) router.refresh();
            return res;
          }}
        />
      )}

      {registering && (
        <RegisterRepositoryDialog
          onClose={() => setRegistering(false)}
          onSubmit={(name) => registerTowerRepository(name)}
          onRegistered={(res) => {
            setRegistering(false);
            setReveal({ fullName: res.fullName, token: res.token, rotated: false });
            router.refresh();
          }}
        />
      )}

      {confirming && (
        <ConfirmDialog
          confirming={confirming}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void run(confirming)}
        />
      )}

      {reveal && (
        <TokenReveal
          fullName={reveal.fullName}
          token={reveal.token}
          origin={origin}
          rotated={reveal.rotated}
          onDone={() => {
            setReveal(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

const CONFIRM: Record<
  Confirming["kind"],
  { label: string; title: string; button: string; body: (name: string) => ReactNode }
> = {
  rotate: {
    label: "Rotate token",
    title: "Rotate the token?",
    button: "Rotate token",
    body: (name) => (
      <>
        The current token for <strong>{name}</strong> stops working immediately. The new one is
        shown once; run its <strong>dev-tasks tower login</strong> line on every machine that
        reports for it.
      </>
    ),
  },
  revoke: {
    label: "Revoke token",
    title: "Revoke the token?",
    button: "Revoke token",
    body: (name) => (
      <>
        The token for <strong>{name}</strong> stops working immediately and its pushes return 401.
        The repository and its reported data are kept. Rotate later to issue a new token.
      </>
    ),
  },
  remove: {
    label: "Remove repository",
    title: "Remove the repository?",
    button: "Remove repository",
    body: (name) => (
      <>
        <strong>{name}</strong> is deleted from the Control Tower with its token and all its
        reported data: PRDs, waves, issues, events and push history. Its pushes return 401. This
        cannot be undone; registering it again starts empty.
      </>
    ),
  },
};

function ConfirmDialog({
  confirming,
  busy,
  onCancel,
  onConfirm,
}: {
  confirming: Confirming;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const c = CONFIRM[confirming.kind];
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef);
  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-label={c.label}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      >
        <header className={styles.header}>
          <h2 className={styles.title}>{c.title}</h2>
        </header>
        <div className={styles.bodyPad}>
          <p className={styles.dialogBody}>{c.body(confirming.repository.summary.full_name)}</p>
        </div>
        <div className={styles.footer}>
          <Button variant="ghost" size="sm" onClick={onCancel} data-initial-focus>
            Cancel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className={confirming.kind === "rotate" ? undefined : styles.destructive}
            onClick={onConfirm}
            disabled={busy}
          >
            {c.button}
          </Button>
        </div>
      </div>
    </div>
  );
}
