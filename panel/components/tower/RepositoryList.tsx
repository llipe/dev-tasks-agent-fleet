"use client";

import type { TowerHideTarget } from "@/lib/domain/tower-hide";
import type { TowerRepositoryView } from "@/lib/tower/ui";

import { RepositoryBlock, type TowerTreeState } from "./RepositoryBlock";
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
 * rendered as markup. Times are relative to the server's clock (`nowMs`), with
 * the exact instant in `title`, so the first render hydrates without a mismatch.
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
  /** Repositories whose "show hidden" is on. */
  showHidden?: ReadonlySet<string>;
  onShowHidden?: (repository: TowerRepositoryView, on: boolean) => void;
  onRetry?: (repository: TowerRepositoryView) => void;
  onHide?: (repository: TowerRepositoryView, target: TowerHideTarget, hidden: boolean) => void;
  busy?: boolean;
} & Omit<RepositorySettingsProps, "repository">;

export function RepositoryList({
  repositories,
  trees,
  showHidden,
  onShowHidden,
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
              showHidden={showHidden?.has(name) ?? false}
              onShowHidden={onShowHidden && ((on) => onShowHidden(r, on))}
              onRetry={onRetry && (() => onRetry(r))}
              onHide={onHide && ((target, hidden) => onHide(r, target, hidden))}
            />
          </li>
        );
      })}
    </ul>
  );
}
