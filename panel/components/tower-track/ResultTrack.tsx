import { useId, type ComponentType, type ReactNode } from "react";

import {
  TrackFailedIcon,
  TrackInProgressIcon,
  TrackNotReportedIcon,
  TrackPassedIcon,
  TrackPendingIcon,
  TrackSkippedIcon,
  type IconProps,
} from "@/components/icons";
import type { CellResult } from "@/lib/tower/names";
import { NotReported } from "./NotReported";
import styles from "./ResultTrack.module.css";
import type { TrackName } from "./track-names";

/**
 * ResultTrack — /DESIGN.md §3.11. One wave's stages or one issue's steps as a
 * row of nodes joined by connectors (S-229, FR-17, FR-19, FR-21, FR-23, FR-27).
 *
 * Presentational only: it draws the cells it is given and decides nothing
 * (D-20). It is server-safe (no state, no effects), and it lives outside
 * `components/tower/` so the dev gallery may import it without touching the
 * S-220 D-4 actions guard (verifier A-47).
 */

/** One step or stage cell, structurally the read contract's `Cell`. */
export interface TrackCell {
  result: CellResult;
  observed_at: string;
  reason: string | null;
}

export interface ResultTrackProps {
  /** Accessible name of the list, e.g. `Issue #42 steps`. */
  label: string;
  /** The positions, in order (`ISSUE_STEP_NAMES` or `WAVE_STAGE_NAMES`). */
  names: readonly TrackName[];
  /** Cells by key. A missing or `null` cell is "not reported"; unknown keys are ignored. */
  cells: Readonly<Record<string, TrackCell | null | undefined>>;
  /**
   * Gap labels by connector of the full names list: `gapLabels[i]` sits between
   * `names[i]` and `names[i + 1]`. `null` draws the connector with no label.
   */
  gapLabels?: readonly (string | null | undefined)[];
  /** Merge the last two positions into one node showing the last cell (FR-21, D-69). */
  mergeLast?: boolean;
  /**
   * A value shown under a node's result, by key (S-230: sub-tasks on Build,
   * the drift count on Fidelity audit, the gate value on Coverage gate). It is
   * also the node's accessible description. The merged node takes the last
   * position's detail; unknown keys are ignored.
   */
  details?: Readonly<Record<string, ReactNode>>;
}

type State = CellResult | "not_reported";

const META: Record<
  State,
  { label: string; icon: ComponentType<IconProps>; iconId: string; weight: IconProps["weight"] }
> = {
  passed: { label: "passed", icon: TrackPassedIcon, iconId: "check-circle", weight: "fill" },
  failed: { label: "failed", icon: TrackFailedIcon, iconId: "x-circle", weight: "fill" },
  skipped: {
    label: "skipped",
    icon: TrackSkippedIcon,
    iconId: "skip-forward-circle",
    weight: "regular",
  },
  in_progress: {
    label: "in progress",
    icon: TrackInProgressIcon,
    iconId: "circle-half",
    weight: "fill",
  },
  pending: { label: "pending", icon: TrackPendingIcon, iconId: "circle", weight: "regular" },
  not_reported: {
    label: "not reported",
    icon: TrackNotReportedIcon,
    iconId: "circle-dashed",
    weight: "regular",
  },
};

/** `YYYY-MM-DD HH:MM:SS UTC` (DESIGN §7.1), or null for an unparseable time. */
function absoluteUtc(value: string): string | null {
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return null;
  const iso = new Date(ms).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}

interface NodeView {
  key: string;
  label: string;
  cell: TrackCell | null;
  detail: ReactNode;
}

export function ResultTrack({
  label,
  names,
  cells,
  gapLabels = [],
  mergeLast = false,
  details = {},
}: ResultTrackProps) {
  const baseId = useId();
  const merge = mergeLast && names.length >= 2;

  const views: NodeView[] = names.map((n) => ({
    key: n.key,
    label: n.label,
    cell: cells[n.key] ?? null,
    detail: Object.hasOwn(details, n.key) ? details[n.key] : undefined,
  }));
  if (merge) {
    const [a, b] = views.splice(-2, 2) as [NodeView, NodeView];
    views.push({
      key: `${a.key}+${b.key}`,
      label: `${a.label} and ${b.label}`,
      cell: b.cell,
      detail: b.detail,
    });
  }

  // The connector before node i carries gap i-1 of the full list. When the last
  // two merge, the last connector carries the final gap and the one before it
  // (Fidelity audit → Merged, always null with no wave, D-69) is not drawn.
  const gapBefore = (i: number): string | null => {
    const g = merge && i === views.length - 1 ? gapLabels[names.length - 2] : gapLabels[i - 1];
    return typeof g === "string" && g !== "" ? g : null;
  };

  return (
    <div className={styles.scroller} data-track-scroller="">
      <ol className={styles.track} aria-label={label}>
        {views.map((v, i) => {
          const state: State = v.cell ? v.cell.result : "not_reported";
          const meta = META[state];
          const Icon = meta.icon;
          const time = v.cell ? absoluteUtc(v.cell.observed_at) : null;
          const name = [v.label, meta.label, time && `observed ${time}`].filter(Boolean).join(", ");
          const reasonId = `${baseId}-reason-${i}`;
          const detailId = `${baseId}-detail-${i}`;
          const skipped = v.cell?.result === "skipped";
          const hasDetail = v.detail !== undefined && v.detail !== null && v.detail !== false;
          const describedBy =
            [skipped ? reasonId : null, hasDetail ? detailId : null].filter(Boolean).join(" ") ||
            undefined;
          const gap = i > 0 ? gapBefore(i) : null;
          return (
            <li key={v.key} className={styles.item}>
              {i > 0 && (
                <span className={styles.connector} data-testid="connector">
                  <span className={styles.line} aria-hidden="true" />
                  {gap !== null && (
                    <span className={styles.gap} data-gap="">
                      <span className={styles.srOnly}>
                        {views[i - 1]!.label} to {v.label}:{" "}
                      </span>
                      {gap}
                    </span>
                  )}
                </span>
              )}
              <div
                role="group"
                tabIndex={0}
                className={styles.node}
                data-result={state}
                aria-label={name}
                aria-describedby={describedBy}
              >
                <span className={styles.icon} data-icon={meta.iconId} aria-hidden="true">
                  <Icon size={16} weight={meta.weight} />
                </span>
                <span className={styles.name}>{v.label}</span>
                <span className={styles.result}>{meta.label}</span>
                {skipped && (
                  <span id={reasonId} className={styles.reason} title={v.cell?.reason ?? undefined}>
                    {v.cell?.reason ? v.cell.reason : <NotReported what="reason" />}
                  </span>
                )}
                {hasDetail && (
                  <span id={detailId} className={styles.detail} data-detail={v.key}>
                    {v.detail}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
