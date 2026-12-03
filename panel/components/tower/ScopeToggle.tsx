"use client";

import { useRef, type KeyboardEvent } from "react";

import type { TowerScope } from "@/lib/tower/read";

import styles from "./TowerTree.module.css";

const OPTIONS: readonly { value: TowerScope; label: string }[] = [
  { value: "recent", label: "Recent" },
  { value: "all", label: "Everything" },
];

/**
 * S-233 (issue 501) — a repository's scope, Recent or Everything (spec §10.3,
 * FR-28; /DESIGN.md §5.10). Recent lists open work and anything shipped inside
 * the default window; Everything lists everything. The scope only decides what
 * the tree lists: counts never depend on it (D-44), and the read module, not
 * this control, applies it.
 *
 * A WAI-ARIA radio group of two options, drawn as the panel's segmented
 * control: one tab stop (the chosen option), the arrow keys move and choose,
 * Space chooses the focused option, and a click chooses.
 */
export function ScopeToggle({
  repository,
  scope,
  onChange,
}: {
  repository: string;
  scope: TowerScope;
  onChange: (scope: TowerScope) => void;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);

  function choose(next: TowerScope) {
    if (next !== scope) onChange(next);
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let to: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") to = (index + 1) % OPTIONS.length;
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp")
      to = (index - 1 + OPTIONS.length) % OPTIONS.length;
    if (to !== null) {
      e.preventDefault();
      choose(OPTIONS[to]!.value);
      refs.current[to]?.focus();
      return;
    }
    if (e.key === " ") {
      // Handled here, so the button's own Space click does not run as well.
      e.preventDefault();
      choose(OPTIONS[index]!.value);
    }
  }

  return (
    <div className={styles.seg} role="radiogroup" aria-label={`Scope of ${repository}`}>
      {OPTIONS.map((o, i) => {
        const checked = o.value === scope;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className={styles.segOpt}
            onClick={() => choose(o.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
