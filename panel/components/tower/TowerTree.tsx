import type { RepositoryTree } from "@/lib/tower/read";
import { towerRowId } from "@/lib/tower/url-state";

import { IssueGroup } from "./IssueRow";
import { PrdRow } from "./PrdRow";
import type { TowerTreeContext } from "./tree-context";
import styles from "./TowerTree.module.css";

/**
 * S-230 (issue 498) — one repository's tree (spec §10.3): its PRDs in the
 * contract's order, then the "No PRD" group (FR-22, D-39). It draws the
 * contract as given: scope, hidden items and rollups are decided by the read
 * module (`lib/tower/read.ts`), never here.
 */
export function TowerTree({ tree, ctx }: { tree: RepositoryTree; ctx: TowerTreeContext }) {
  if (tree.prds.length === 0 && tree.no_prd_issues.length === 0) {
    return <p className={styles.emptyRow}>No PRD or issue is reported yet.</p>;
  }
  return (
    <div className={styles.tree} data-testid="tower-tree">
      {tree.prds.map((p) => (
        <PrdRow key={p.slug} prd={p} ctx={ctx} />
      ))}
      {tree.no_prd_issues.length > 0 && (
        <IssueGroup
          id={towerRowId({ kind: "no_prd", repository: ctx.repository })}
          name="No PRD"
          testId="group-no-prd"
          issues={tree.no_prd_issues}
          parentHidden={false}
          ctx={ctx}
        />
      )}
    </div>
  );
}
