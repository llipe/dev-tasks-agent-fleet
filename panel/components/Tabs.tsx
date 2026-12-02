"use client";

import { useRef, type KeyboardEvent, type ReactNode } from "react";

import styles from "./Tabs.module.css";

/**
 * Tabs — /DESIGN.md §3.11 (S-225 / issue 519; D-28, FR-2).
 *
 * The `CadencePicker` tablist pattern (`role="tablist"`, `role="tab"`,
 * `aria-selected`) extracted into a shared, controlled component and completed
 * with the WAI-ARIA tabs keyboard model:
 *
 *   - ArrowRight / ArrowLeft move focus and selection to the next / previous
 *     tab, wrapping at either end; Home / End jump to the first / last tab
 *     (automatic activation: focus and selection move together);
 *   - a roving `tabindex`: only the selected tab is in the tab order;
 *   - each tab `aria-controls` its `tabpanel`, which is `aria-labelledby` it.
 *
 * Every panel is rendered; the unselected ones carry `hidden`, so switching is
 * instant and the server-rendered content of each panel is already there.
 * Controlled: the parent owns the selected id and where it is stored (the
 * repository page keeps it in `?tab=`). The tablist scrolls horizontally inside
 * its own container when the tabs overflow, so it never widens the page (D-35).
 */
export interface TabItem {
  id: string;
  label: string;
  panel: ReactNode;
}

export interface TabsProps {
  /** Accessible name of the tablist. */
  label: string;
  /** Prefix for the tab and panel element ids; unique on the page. */
  idPrefix: string;
  items: TabItem[];
  selected: string;
  onSelect: (id: string) => void;
  className?: string;
}

export function tabId(idPrefix: string, id: string): string {
  return `${idPrefix}-tab-${id}`;
}

export function panelId(idPrefix: string, id: string): string {
  return `${idPrefix}-panel-${id}`;
}

export function Tabs({ label, idPrefix, items, selected, onSelect, className }: TabsProps) {
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = items.length - 1;
    let target: number;
    switch (event.key) {
      case "ArrowRight":
        target = index === last ? 0 : index + 1;
        break;
      case "ArrowLeft":
        target = index === 0 ? last : index - 1;
        break;
      case "Home":
        target = 0;
        break;
      case "End":
        target = last;
        break;
      default:
        return;
    }
    event.preventDefault();
    const next = items[target]!;
    onSelect(next.id);
    tabRefs.current.get(next.id)?.focus();
  }

  return (
    <div className={[styles.tabs, className].filter(Boolean).join(" ")}>
      <div className={styles.scroller}>
        <div className={styles.list} role="tablist" aria-label={label}>
          {items.map((item, index) => {
            const isSelected = item.id === selected;
            return (
              <button
                key={item.id}
                ref={(el) => {
                  if (el) tabRefs.current.set(item.id, el);
                  else tabRefs.current.delete(item.id);
                }}
                type="button"
                role="tab"
                id={tabId(idPrefix, item.id)}
                aria-selected={isSelected}
                aria-controls={panelId(idPrefix, item.id)}
                tabIndex={isSelected ? 0 : -1}
                className={`${styles.tab} ${isSelected ? styles.active : ""}`}
                onClick={() => {
                  if (!isSelected) onSelect(item.id);
                }}
                onKeyDown={(event) => move(event, index)}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>
      {items.map((item) => (
        <div
          key={item.id}
          role="tabpanel"
          id={panelId(idPrefix, item.id)}
          aria-labelledby={tabId(idPrefix, item.id)}
          hidden={item.id !== selected}
          className={styles.panel}
        >
          {item.panel}
        </div>
      ))}
    </div>
  );
}
