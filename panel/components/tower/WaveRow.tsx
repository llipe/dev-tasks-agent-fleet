import { HierarchyRow } from "@/components/tower-track/HierarchyRow";
import { NotReported } from "@/components/tower-track/NotReported";
import { ResultTrack } from "@/components/tower-track/ResultTrack";
import { WAVE_STAGE_NAMES } from "@/components/tower-track/track-names";
import type { Prd, Wave } from "@/lib/tower/read";
import { towerRowId } from "@/lib/tower/url-state";

import { HideControl } from "./HideControl";
import { IssueRow } from "./IssueRow";
import { WaveMetrics } from "./WaveMetrics";
import type { TowerTreeContext } from "./tree-context";
import styles from "./TowerTree.module.css";

/**
 * S-230 (issue 498) — one wave row (spec §10.3, S-230-AC-3, FR-17, AC-9, AC-10):
 * its name, the eight-stage track with "n of m issues shipped" on Build, its
 * scope when reported, and, expanded, its issues in number order. Stages the
 * sender did not report are "not reported" nodes; nothing is inferred from
 * the issues (D-20, D-57). S-231 (issue 499): `WaveMetrics` adds its
 * rollups: elapsed, blocked, the oldest open issue's age, and the rework and
 * pull-request totals (FR-18).
 */
export function WaveRow({ wave, prd, ctx }: { wave: Wave; prd: Prd; ctx: TowerTreeContext }) {
  const id = towerRowId({
    kind: "wave",
    repository: ctx.repository,
    prd: prd.slug,
    wave: wave.key,
  });
  return (
    <div
      className={styles.rowWrap}
      data-testid={`wave-${prd.slug}-${wave.key}`}
      data-hidden={wave.hidden || undefined}
    >
      <HierarchyRow
        name={
          wave.name !== null ? (
            wave.name
          ) : (
            <>
              {wave.key} <NotReported what="title" />
            </>
          )
        }
        header={
          <>
            <ResultTrack
              label={`${wave.key} stages`}
              names={WAVE_STAGE_NAMES}
              cells={wave.stages}
              details={{ build: `${wave.issues_shipped} of ${wave.issues_total} issues shipped` }}
            />
            <WaveMetrics wave={wave} nowMs={ctx.nowMs} />
            {wave.scope !== null && (
              <span className={styles.scope} data-testid="wave-scope">
                {wave.scope}
              </span>
            )}
            <HideControl
              hidden={wave.hidden}
              parentHidden={prd.hidden}
              target={{ kind: "wave", prd_slug: prd.slug, key: wave.key }}
              what={`wave ${wave.key} of PRD ${prd.slug}`}
              ctx={ctx}
            />
          </>
        }
        open={ctx.open.has(id)}
        onOpenChange={(o) => ctx.onToggle(id, o)}
      >
        {wave.issues.length === 0 ? (
          <p className={styles.emptyRow}>No issue is reported in this wave.</p>
        ) : (
          wave.issues.map((i) => (
            <IssueRow key={i.number} issue={i} parentHidden={wave.hidden} ctx={ctx} />
          ))
        )}
      </HierarchyRow>
    </div>
  );
}
