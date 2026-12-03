"use client";

import type { TowerHideTarget } from "@/lib/domain/tower-hide";
import type { TowerScope } from "@/lib/tower/read";
import type { TowerRepositoryView } from "@/lib/tower/ui";

import { RepositoryBlock, type TowerRefreshError, type TowerTreeState } from "./RepositoryBlock";
import type { RepositorySettingsProps } from "./RepositorySettings";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — the list of tower repositories (spec §10.2, D-30); since
 * S-230 (issue 498) each entry is a `RepositoryBlock` holding the repository's
 * PRD → wave → issue tree (spec §10.3). The Wave A stats, the empty state and
 * the settings are unchanged; the hierarchy props are optional, so a list
 * without them renders the Wave A blocks collapsed.
 *
 * Everything shown comes from the summary or the tree as text: no field is
 * rendered as markup. Times are relative to `nowMs`, with the exact instant in
 * `title`. Since S-231 (issue 499) `nowMs` is the page's client clock
 * (`useTowerClock` in `TowerClient`): it starts at the server's time, so the
 * first render hydrates without a mismatch, then ticks, so relative times and
 * the tree's elapsed and waiting values advance with no refetch. The `stale`
 * pill does not tick: it is the server's verdict from the summary and changes
 * only when the summary is read again (a live read or a reload, S-232).
 * S-233 (issue 501): each repository's scope, Recent unless it is in
 * `scopeAll` (kept in the URL).
 */
export type RepositoryListProps = {
  repositories: TowerRepositoryView[];
  origin: string;
  nowMs: number;
  /** Row ids of the open rows (the URL state). */
  open?: ReadonlySet<string>;
  onToggle?: (id: string, open: boolean) => void;
  /** Trees by `full_name`. */
  trees?: Readonly<Record<string, TowerTreeState | undefined>>;
  /** S-232: a failed live read per repository, by `full_name`. */
  refreshErrors?: Readonly<Record<string, TowerRefreshError | undefined>>;
  /** Repositories whose "show hidden" is on. */
  showHidden?: ReadonlySet<string>;
  onShowHidden?: (repository: TowerRepositoryView, on: boolean) => void;
  /** S-233: repositories whose scope is Everything. */
  scopeAll?: ReadonlySet<string>;
  onScope?: (repository: TowerRepositoryView, scope: TowerScope) => void;
  onRetry?: (repository: TowerRepositoryView) => void;
  onHide?: (repository: TowerRepositoryView, target: TowerHideTarget, hidden: boolean) => void;
  busy?: boolean;
} & Omit<RepositorySettingsProps, "repository">;

export function RepositoryList({
  repositories,
  trees,
  refreshErrors,
  showHidden,
  onShowHidden,
  scopeAll,
  onScope,
  onRetry,
  onHide,
  ...rest
}: RepositoryListProps) {
  return (
    <ul className={styles.list} aria-label="Tower repositories">
      {repositories.map((r) => {
        const name = r.summary.full_name;
        return (
          <li key={r.id}>
            <RepositoryBlock
              {...rest}
              repository={r}
              tree={trees?.[name]}
              refreshError={refreshErrors?.[name]}
              showHidden={showHidden?.has(name) ?? false}
              onShowHidden={onShowHidden && ((on) => onShowHidden(r, on))}
              scope={scopeAll?.has(name) ? "all" : "recent"}
              onScope={onScope && ((scope) => onScope(r, scope))}
              onRetry={onRetry && (() => onRetry(r))}
              onHide={onHide && ((target, hidden) => onHide(r, target, hidden))}
            />
          </li>
        );
      })}
    </ul>
  );
}
