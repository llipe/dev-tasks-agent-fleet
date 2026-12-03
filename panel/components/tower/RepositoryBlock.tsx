"use client";

import { useId, type CSSProperties } from "react";

import { Button } from "@/components/Button";
import { CaretRightIcon } from "@/components/icons";
import type { TowerHideTarget } from "@/lib/domain/tower-hide";
import { formatClock, formatRelative } from "@/lib/format";
import type { TowerTreeView } from "@/lib/tower/page-data";
import type { TowerScope } from "@/lib/tower/read";
import {
  TOKEN_PLACEHOLDER,
  towerCount,
  towerLoginLine,
  towerShowsStale,
  type TowerRepositoryView,
} from "@/lib/tower/ui";
import { towerRowId } from "@/lib/tower/url-state";

import { RepositorySettings, type RepositorySettingsProps } from "./RepositorySettings";
import { ScopeToggle } from "./ScopeToggle";
import { TowerTree } from "./TowerTree";
import styles from "./Tower.module.css";
import tree from "./TowerTree.module.css";

/**
 * S-232: a live read of the repository that failed. The block keeps its last
 * good data and shows the message with the time of the failure (S-232-AC-5).
 */
export interface TowerRefreshError {
  message: string;
  /** Epoch milliseconds. */
  at: number;
}

/** The browser's time zone: a refresh error is client state, never server-rendered. */
function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** One repository's tree as the page holds it. */
export type TowerTreeState =
  | { status: "ready"; view: TowerTreeView; error?: string }
  | { status: "loading" }
  | { status: "error"; message: string };

export type RepositoryBlockProps = {
  repository: TowerRepositoryView;
  origin: string;
  nowMs: number;
  /** Row ids of the open rows (the URL state). */
  open?: ReadonlySet<string>;
  onToggle?: (id: string, open: boolean) => void;
  /** The tree, once read; absent for a collapsed block that was never opened. */
  tree?: TowerTreeState;
  /** S-232: the last failed live read, until a read succeeds. */
  refreshError?: TowerRefreshError;
  /** "Show hidden" is on for this repository (D-85, kept in the URL). */
  showHidden?: boolean;
  onShowHidden?: (on: boolean) => void;
  /** S-233: the repository's scope, Recent by default (kept in the URL). */
  scope?: TowerScope;
  onScope?: (scope: TowerScope) => void;
  onRetry?: () => void;
  onHide?: (target: TowerHideTarget, hidden: boolean) => void;
  busy?: boolean;
} & Omit<RepositorySettingsProps, "repository">;

const EMPTY: ReadonlySet<string> = new Set();

/**
 * S-230 (issue 498) — one repository block on `/tower` (spec §10.3, S-230-AC-1):
 * the repository's name as a disclosure, its PRD and issue counts and last
 * reported time, Wave A's push stats and settings (S-226, which stay
 * reachable), and, expanded, its PRD → wave → issue tree with a "Show hidden"
 * toggle (D-85).
 *
 * A repository with no accepted push has nothing to expand: it shows the
 * next CLI step instead (FR-32). The counts are the summary's, or the loaded
 * tree's when there is one (fresher, and with "show hidden" they count what
 * is listed). Everything shown comes from the read contract as text.
 *
 * S-233 (issue 501): a repository the contract marks `stale` shows a "stale"
 * text pill beside its name, and its body (stats, tree) is dimmed by color
 * only (`data-stale`, /DESIGN.md §3.14): it stays readable, expandable and
 * focusable. The page never decides staleness (D-35). A repository with no
 * accepted push shows the empty state, which wins over stale (FR-32). Expanded,
 * the toolbar holds the Recent / Everything scope beside "Show hidden".
 */
export function RepositoryBlock({
  repository,
  origin,
  nowMs,
  open = EMPTY,
  onToggle,
  tree: state,
  refreshError,
  showHidden = false,
  onShowHidden,
  scope = "recent",
  onScope,
  onRetry,
  onHide,
  busy,
  ...settings
}: RepositoryBlockProps) {
  const uid = useId();
  const s = repository.summary;
  const name = s.full_name;
  const rowId = towerRowId({ kind: "repository", repository: name });
  const isOpen = open.has(rowId);
  const expandable = s.last_accepted_at !== null;
  // The empty state wins over stale (FR-32): a repository with no accepted push
  // is never stale in the contract, and is not drawn stale if it ever said so.
  const stale = towerShowsStale(s);
  const counts = state?.status === "ready" ? state.view.tree : s;
  const bodyId = `${uid}-body`;

  return (
    <article className={styles.card} aria-labelledby={`${uid}-name`} data-testid="tower-repository">
      <div className={styles.cardHead}>
        <h2 className={styles.name} id={`${uid}-name`}>
          {expandable ? (
            <button
              type="button"
              className={tree.blockToggle}
              aria-expanded={isOpen}
              aria-controls={bodyId}
              onClick={() => onToggle?.(rowId, !isOpen)}
            >
              <span className={tree.caret} data-open={isOpen ? "" : undefined} aria-hidden="true">
                <CaretRightIcon size={12} />
              </span>
              {name}
            </button>
          ) : (
            name
          )}
        </h2>
        {stale && (
          <span
            className={styles.pill}
            style={{ "--st-color": "var(--st-timeout)" } as CSSProperties}
            data-testid="stale-pill"
          >
            <span className={styles.dot} aria-hidden="true" />
            stale
          </span>
        )}
      </div>

      <div className={styles.body} data-stale={stale ? "" : undefined}>
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt>Reported</dt>
            <dd>
              <span data-testid="prd-count">{towerCount(counts.prd_count, "PRD", "PRDs")}</span>
              {" · "}
              <span data-testid="issue-count">
                {towerCount(counts.issue_count, "issue", "issues")}
              </span>
            </dd>
          </div>
          {s.last_accepted_at !== null && (
            <div className={styles.stat}>
              <dt>Last reported</dt>
              <dd data-testid="last-reported" title={s.last_accepted_at}>
                {formatRelative(s.last_accepted_at, nowMs)}
              </dd>
            </div>
          )}
          {s.last_push_outcome !== null && (
            <div className={styles.stat}>
              <dt>Last push</dt>
              <dd data-testid="last-outcome">{s.last_push_outcome}</dd>
            </div>
          )}
          {s.rejected_since !== null && (
            <div className={`${styles.stat} ${styles.rejected}`}>
              <dt>Pushes rejected since</dt>
              <dd data-testid="rejected-since" title={s.rejected_since}>
                {formatRelative(s.rejected_since, nowMs)}
              </dd>
            </div>
          )}
          <div className={styles.stat}>
            <dt>Last day</dt>
            <dd data-testid="pushes-last-day">
              {s.pushes_last_day.accepted} accepted · {s.pushes_last_day.rejected} rejected
            </dd>
          </div>
          <div className={styles.stat}>
            <dt>Held events</dt>
            <dd data-testid="held-events">{s.held_events}</dd>
          </div>
        </dl>

        {refreshError && (
          <p className={styles.refreshError} role="status" data-testid="refresh-error">
            {refreshError.message}{" "}
            <span className={styles.refreshTime}>
              Failed at{" "}
              <time dateTime={new Date(refreshError.at).toISOString()}>
                {formatClock(refreshError.at, localTimeZone())}
              </time>
              .
            </span>
          </p>
        )}

        {!expandable && (
          <div className={styles.empty}>
            <p className={styles.emptyBody}>
              No accepted push yet. In a clone of this repository, run the line shown when it was
              registered (rotate the token if you no longer have it), then sync:
            </p>
            <code className={styles.code}>{towerLoginLine(origin, TOKEN_PLACEHOLDER)}</code>
            <code className={styles.code}>dev-tasks tower sync</code>
          </div>
        )}

        {expandable && (
          <div id={bodyId} className={tree.blockBody} hidden={!isOpen}>
            {isOpen && (
              <>
                <div className={tree.toolbar}>
                  <ScopeToggle
                    repository={name}
                    scope={scope}
                    onChange={(next) => onScope?.(next)}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={showHidden}
                    onClick={() => onShowHidden?.(!showHidden)}
                  >
                    Show hidden
                  </Button>
                </div>
                <TreeBody
                  state={state}
                  onRetry={onRetry}
                  ctx={{
                    repository: name,
                    open,
                    onToggle: (id, o) => onToggle?.(id, o),
                    nowMs,
                    onHide,
                    busy,
                  }}
                />
              </>
            )}
          </div>
        )}
      </div>

      <RepositorySettings repository={repository} {...settings} />
    </article>
  );
}

function TreeBody({
  state,
  onRetry,
  ctx,
}: {
  state: TowerTreeState | undefined;
  onRetry?: () => void;
  ctx: Parameters<typeof TowerTree>[0]["ctx"];
}) {
  const error =
    state?.status === "error" ? state.message : state?.status === "ready" ? state.error : undefined;
  return (
    <>
      {error !== undefined && (
        <p className={tree.error} role="alert">
          {error}
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          )}
        </p>
      )}
      {(state === undefined || state.status === "loading") && (
        <p className={tree.status} role="status">
          Loading the hierarchy…
        </p>
      )}
      {state?.status === "ready" && <TowerTree tree={state.view.tree} ctx={ctx} />}
    </>
  );
}
