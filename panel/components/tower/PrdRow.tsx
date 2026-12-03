import type { CSSProperties } from "react";

import { HierarchyRow } from "@/components/tower-track/HierarchyRow";
import { NotReported } from "@/components/tower-track/NotReported";
import { formatRelative } from "@/lib/format";
import type { RoadmapStatus } from "@/lib/tower/names";
import type { Prd } from "@/lib/tower/read";
import { TOWER_PRD_STATUS_LABEL } from "@/lib/tower/ui";
import { towerRowId } from "@/lib/tower/url-state";

import { HideControl } from "./HideControl";
import { IssueGroup } from "./IssueRow";
import type { TowerTreeContext } from "./tree-context";
import { WaveRow } from "./WaveRow";
import styles from "./TowerTree.module.css";

const STATUS_COLOR: Record<RoadmapStatus, string> = {
  not_started: "var(--muted)",
  in_progress: "var(--color-accent)",
  done: "var(--st-ok)",
};

/**
 * S-230 (issue 498) — one PRD row (spec §10.3, S-230-AC-2, FR-16, AC-9): its
 * title (or slug and "title not reported"), roadmap status, waves shipped of
 * total, issues shipped of total with a progress bar, and last activity; the
 * rollups are the contract's (D-44), never recomputed here. Expanded: its
 * waves in order, then the "No wave" group (D-39).
 */
export function PrdRow({ prd, ctx }: { prd: Prd; ctx: TowerTreeContext }) {
  const id = towerRowId({ kind: "prd", repository: ctx.repository, prd: prd.slug });
  const noWaveId = towerRowId({ kind: "no_wave", repository: ctx.repository, prd: prd.slug });
  const shipped = `${prd.issues_shipped} of ${prd.issues_total} issues shipped`;
  const pct = prd.issues_total > 0 ? (100 * prd.issues_shipped) / prd.issues_total : 0;
  const empty = prd.waves.length === 0 && prd.no_wave_issues.length === 0;

  return (
    <div
      className={styles.rowWrap}
      data-testid={`prd-${prd.slug}`}
      data-hidden={prd.hidden || undefined}
    >
      <HierarchyRow
        name={
          prd.title !== null ? (
            prd.title
          ) : (
            <>
              {prd.slug} <NotReported what="title" />
            </>
          )
        }
        header={
          <>
            <span data-testid="prd-status">
              {prd.status !== null ? (
                <span
                  className={styles.pill}
                  style={{ "--st-color": STATUS_COLOR[prd.status] } as CSSProperties}
                >
                  <span className={styles.dot} aria-hidden="true" />
                  {TOWER_PRD_STATUS_LABEL[prd.status]}
                </span>
              ) : (
                <NotReported />
              )}
            </span>
            <span className={styles.count}>
              {prd.waves_shipped} of {prd.waves_total} waves shipped
            </span>
            <span className={styles.count}>{shipped}</span>
            <span
              className={styles.bar}
              role="progressbar"
              aria-label={`${prd.title ?? prd.slug} issues shipped`}
              aria-valuemin={0}
              aria-valuemax={prd.issues_total}
              aria-valuenow={prd.issues_shipped}
              aria-valuetext={shipped}
            >
              <span className={styles.barFill} style={{ width: `${pct}%` }} />
            </span>
            <span className={styles.meta} data-testid="prd-last-activity">
              <span className={styles.metaLabel}>Last activity</span>
              {prd.last_activity_at !== null ? (
                <span title={prd.last_activity_at}>
                  {formatRelative(prd.last_activity_at, ctx.nowMs)}
                </span>
              ) : (
                <NotReported />
              )}
            </span>
            <HideControl
              hidden={prd.hidden}
              parentHidden={false}
              target={{ kind: "prd", slug: prd.slug }}
              what={`PRD ${prd.slug}`}
              ctx={ctx}
            />
          </>
        }
        open={ctx.open.has(id)}
        onOpenChange={(o) => ctx.onToggle(id, o)}
      >
        {empty ? (
          <p className={styles.emptyRow}>No wave or issue is reported for this PRD.</p>
        ) : (
          <>
            {prd.waves.map((w) => (
              <WaveRow key={w.key} wave={w} prd={prd} ctx={ctx} />
            ))}
            {prd.no_wave_issues.length > 0 && (
              <IssueGroup
                id={noWaveId}
                name="No wave"
                testId="group-no-wave"
                issues={prd.no_wave_issues}
                parentHidden={prd.hidden}
                ctx={ctx}
              />
            )}
          </>
        )}
      </HierarchyRow>
    </div>
  );
}
