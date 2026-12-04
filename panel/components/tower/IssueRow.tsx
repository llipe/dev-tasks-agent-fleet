import { HierarchyRow } from "@/components/tower-track/HierarchyRow";
import { NotReported } from "@/components/tower-track/NotReported";
import { ResultTrack } from "@/components/tower-track/ResultTrack";
import { ISSUE_STEP_NAMES } from "@/components/tower-track/track-names";
import { formatTowerDuration } from "@/lib/tower/format-duration";
import type { Issue } from "@/lib/tower/read";
import { towerCount } from "@/lib/tower/ui";

import { HideControl } from "./HideControl";
import { IssueMetrics } from "./IssueMetrics";
import type { TowerTreeContext } from "./tree-context";
import styles from "./TowerTree.module.css";

/**
 * S-230 (issue 498) — one issue row (spec §10.3, S-230-AC-4, FR-19–FR-21): its
 * number and title, and its eight steps, or seven when it has no wave
 * (Merged and Shipped as one node, FR-21). Build shows the sub-tasks done of
 * total, Fidelity audit the drift count, Coverage gate the gate value and its
 * reason (AC-11). Every `null` reads as the D-83 table says: a missing title,
 * sub-tasks, drift count or gate is "not reported"; a reported `0` is `0`.
 *
 * S-231 (issue 499): each connector shows its gap from `step_gaps_seconds` in
 * the D-82 form (none for a `null` gap, FR-23), and `IssueMetrics` shows
 * elapsed, waiting on you, rework, pull requests (a link only for an
 * `https://github.com/` URL, S-230-AC-8), events and workflow agents, ticking
 * from the page's one clock (`ctx.nowMs`). Every pushed string is text.
 */
export function IssueRow({
  issue,
  parentHidden,
  ctx,
}: {
  issue: Issue;
  /** The issue's wave (or, with no wave, its PRD) is hidden. */
  parentHidden: boolean;
  ctx: TowerTreeContext;
}) {
  const n = issue.number;
  const gate = issue.coverage_gate;
  const details = {
    build: issue.subtasks ? `${issue.subtasks.done}/${issue.subtasks.total}` : <NotReported />,
    fidelity_audit:
      issue.drift_findings === null ? (
        <NotReported />
      ) : (
        towerCount(issue.drift_findings, "drift finding", "drift findings")
      ),
    coverage_gate:
      gate === null ? (
        <NotReported />
      ) : (
        <>
          <span>{gate.value}</span>
          {gate.reason ? (
            <span className={styles.gateReason} title={gate.reason}>
              {gate.reason}
            </span>
          ) : gate.value !== "PASS" ? (
            <NotReported what="reason" />
          ) : null}
        </>
      ),
  };

  return (
    <div
      className={styles.rowWrap}
      data-testid={`issue-${n}`}
      data-hidden={issue.hidden || undefined}
    >
      <HierarchyRow
        name={
          <span className={styles.issueName} data-testid="issue-name">
            <span className={styles.number}>#{n}</span>{" "}
            {issue.title !== null ? (
              <span className={styles.title}>{issue.title}</span>
            ) : (
              <NotReported what="title" />
            )}
          </span>
        }
        header={
          <>
            <ResultTrack
              label={`Issue #${n} steps`}
              names={ISSUE_STEP_NAMES}
              cells={issue.steps}
              mergeLast={!issue.in_wave}
              gapLabels={issue.step_gaps_seconds.map(formatTowerDuration)}
              details={details}
            />
            <IssueMetrics issue={issue} nowMs={ctx.nowMs} />
            <HideControl
              hidden={issue.hidden}
              parentHidden={parentHidden}
              target={{ kind: "issue", number: n }}
              what={`issue #${n}`}
              ctx={ctx}
            />
          </>
        }
      />
    </div>
  );
}

/**
 * The "No PRD" group (after the PRDs) or a PRD's "No wave" group (after its
 * waves) — D-39, FR-22. Drawn only when it holds an issue.
 */
export function IssueGroup({
  id,
  name,
  testId,
  issues,
  parentHidden,
  ctx,
}: {
  id: string;
  name: string;
  testId: string;
  issues: Issue[];
  parentHidden: boolean;
  ctx: TowerTreeContext;
}) {
  return (
    <div className={styles.rowWrap} data-testid={testId}>
      <HierarchyRow
        name={name}
        header={
          <span className={styles.count}>{towerCount(issues.length, "issue", "issues")}</span>
        }
        open={ctx.open.has(id)}
        onOpenChange={(o) => ctx.onToggle(id, o)}
      >
        {issues.map((i) => (
          <IssueRow key={i.number} issue={i} parentHidden={parentHidden} ctx={ctx} />
        ))}
      </HierarchyRow>
    </div>
  );
}
