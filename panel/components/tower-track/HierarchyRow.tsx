"use client";

import { useId, useState, type ReactNode } from "react";

import { CaretRightIcon } from "@/components/icons";
import styles from "./HierarchyRow.module.css";

/**
 * HierarchyRow — /DESIGN.md §3.12. One row of the Control Tower tree
 * (repository → PRD → wave → issue). A row with children has a disclosure
 * button (`aria-expanded`, `aria-controls`); a leaf row has none.
 *
 * The header content (pills, a `ResultTrack`, metrics) sits beside the button,
 * never inside it, so the track's nodes stay their own tab stops. Collapsed by
 * default; a caller may control the state (`open` + `onOpenChange`), which
 * S-230 uses to keep expansion in the URL query.
 */
export interface HierarchyRowProps {
  /** The row's name, shown in the disclosure button (or as text on a leaf). */
  name: ReactNode;
  /** Header content beside the name. */
  header?: ReactNode;
  /** The body: child rows. Absent means a leaf row. */
  children?: ReactNode;
  /** Controlled open state. */
  open?: boolean;
  /** Initial state when uncontrolled. */
  defaultOpen?: boolean;
  /** Called with the requested state on every toggle. */
  onOpenChange?: (open: boolean) => void;
}

export function HierarchyRow({
  name,
  header,
  children,
  open,
  defaultOpen = false,
  onOpenChange,
}: HierarchyRowProps) {
  const bodyId = useId();
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const isOpen = open ?? ownOpen;
  const hasBody = children !== undefined && children !== null && children !== false;

  const toggle = () => {
    const next = !isOpen;
    if (open === undefined) setOwnOpen(next);
    onOpenChange?.(next);
  };

  return (
    <div className={styles.row}>
      <div className={styles.header}>
        {hasBody ? (
          <button
            type="button"
            className={styles.toggle}
            aria-expanded={isOpen}
            aria-controls={bodyId}
            onClick={toggle}
          >
            <span className={styles.caret} data-open={isOpen ? "" : undefined} aria-hidden="true">
              <CaretRightIcon size={12} />
            </span>
            <span className={styles.name}>{name}</span>
          </button>
        ) : (
          <span className={styles.leaf}>
            <span className={styles.spacer} aria-hidden="true" />
            <span className={styles.name}>{name}</span>
          </span>
        )}
        {header !== undefined && <div className={styles.meta}>{header}</div>}
      </div>
      {hasBody && (
        <div id={bodyId} className={styles.body} hidden={!isOpen}>
          {isOpen ? children : null}
        </div>
      )}
    </div>
  );
}
