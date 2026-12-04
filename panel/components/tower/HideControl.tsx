import { Button } from "@/components/Button";
import type { TowerHideTarget } from "@/lib/domain/tower-hide";

import type { TowerTreeContext } from "./tree-context";
import styles from "./TowerTree.module.css";

/**
 * S-230 (issue 498) — a row's hide state and control (S-230-AC-10, D-60, D-85).
 *
 * A visible item has **Hide**. A hidden item carries a `hidden` text label
 * and, when it is hidden on its own (its parent is not hidden), **Unhide**.
 * An item hidden only through its PRD or wave shows the label alone: the
 * contract's `hidden` does not say whether its own flag is set, and unhiding
 * the parent is what shows it again. No confirmation: hiding deletes nothing
 * and is undone by Unhide (D-85). The accessible name names the item.
 */
export function HideControl({
  hidden,
  parentHidden,
  target,
  what,
  ctx,
}: {
  hidden: boolean;
  parentHidden: boolean;
  target: TowerHideTarget;
  /** The item in the accessible name: `issue` and its number, `PRD ops-console`. */
  what: string;
  ctx: TowerTreeContext;
}) {
  const { onHide } = ctx;
  return (
    <span className={styles.hideControl}>
      {hidden && <span className={styles.hiddenTag}>hidden</span>}
      {onHide && !hidden && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Hide ${what}`}
          disabled={ctx.busy}
          onClick={() => onHide(target, true)}
        >
          Hide
        </Button>
      )}
      {onHide && hidden && !parentHidden && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Unhide ${what}`}
          disabled={ctx.busy}
          onClick={() => onHide(target, false)}
        >
          Unhide
        </Button>
      )}
    </span>
  );
}
