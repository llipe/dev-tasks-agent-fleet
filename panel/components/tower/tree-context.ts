import type { TowerHideTarget } from "@/lib/domain/tower-hide";

/**
 * S-230 (issue 498) — what every row of one repository's tree needs: which rows
 * are open (the URL state, D-85), how to toggle one, the server clock for
 * relative times, and the hide action when the page offers it.
 */
export interface TowerTreeContext {
  /** The repository's `owner/name`; row ids are built from it. */
  repository: string;
  /** Row ids (`towerRowId`) of the open rows. */
  open: ReadonlySet<string>;
  onToggle: (id: string, open: boolean) => void;
  /** The clock relative times are read against (the server's, for hydration). */
  nowMs: number;
  /** Hide (`hidden` true) or unhide. Absent: no hide controls are drawn. */
  onHide?: (target: TowerHideTarget, hidden: boolean) => void;
  /** A hide is in flight: the hide controls are disabled. */
  busy?: boolean;
}
