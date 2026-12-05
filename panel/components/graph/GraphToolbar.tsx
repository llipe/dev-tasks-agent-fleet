"use client";

import { useId, useState, type KeyboardEvent, type Ref } from "react";

import { Toggle } from "@/components/Toggle";
import type { FilterOptions, FilterState } from "@/lib/graph/filter";
import type { SearchHit } from "@/lib/graph/search";

import styles from "./GraphViewer.module.css";

/**
 * The graph toolbar (S-228 / issue 522; story AC1, AC2, AC6; FR-18; spec
 * §8.5 "Search", "Filters").
 *
 *   - Search: a combobox over a listbox of at most 20 results
 *     (`lib/graph/search.ts`). ArrowDown/ArrowUp move the active option
 *     (`aria-activedescendant`), Enter selects it (the first one when none
 *     is active), a click selects; the list then closes and the query stays.
 *     No hit shows "No matching nodes.". Esc with the list open closes it and
 *     stops there; otherwise it reaches the viewer, which clears the focus.
 *     The `/` shortcut lives in the viewer and ignores this field.
 *   - Filters: `file_type` and `relation` multi-selects, one checkbox per
 *     value present, inside a disclosure whose summary counts the selection.
 *     An empty `file_type` reads "(no file type)".
 *   - "Show INFERRED and AMBIGUOUS links": a switch, off by default.
 *
 * Every control is a native, focusable element in this DOM order, so Tab
 * walks search → File type → Relation → the switch.
 */

export interface GraphToolbarProps {
  searchInputRef: Ref<HTMLInputElement>;
  search: (query: string) => SearchHit[];
  onSelectNode: (key: string) => void;
  options: FilterOptions;
  filter: FilterState;
  onFilterChange: (next: FilterState) => void;
}

function toggled(set: ReadonlySet<string>, value: string): Set<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

function MultiSelect({
  legend,
  values,
  selected,
  display,
  onToggle,
}: Readonly<{
  legend: string;
  values: string[];
  selected: ReadonlySet<string>;
  display: (value: string) => string;
  onToggle: (value: string) => void;
}>) {
  const count = values.filter((v) => selected.has(v)).length;
  return (
    <details className={styles.multi}>
      <summary
        className={styles.multiSummary}
      >{`${legend} · ${count} of ${values.length}`}</summary>
      <fieldset className={styles.multiOptions}>
        <legend className={styles.multiLegend}>{legend}</legend>
        {values.map((value) => (
          <label key={value} className={styles.option}>
            <input type="checkbox" checked={selected.has(value)} onChange={() => onToggle(value)} />
            {display(value)}
          </label>
        ))}
      </fieldset>
    </details>
  );
}

export function GraphToolbar({
  searchInputRef,
  search,
  onSelectNode,
  options,
  filter,
  onFilterChange,
}: Readonly<GraphToolbarProps>) {
  const listId = useId();
  const switchLabelId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const hits = open ? search(query) : [];
  const searching = open && query.trim() !== "";
  const listed = searching && hits.length > 0;
  const optionId = (i: number) => `${listId}-option-${i}`;

  const select = (hit: SearchHit | undefined) => {
    if (hit === undefined) return;
    setOpen(false);
    setActive(-1);
    onSelectNode(hit.key);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!listed) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i + step + hits.length) % hits.length);
    } else if (event.key === "Enter") {
      if (!listed) return;
      event.preventDefault();
      select(hits[active >= 0 && active < hits.length ? active : 0]);
    } else if (event.key === "Escape" && searching) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  };

  return (
    <div className={styles.toolbar}>
      <div className={styles.search}>
        <input
          ref={searchInputRef}
          type="search"
          role="combobox"
          className={styles.searchInput}
          aria-label="Search nodes"
          aria-autocomplete="list"
          aria-expanded={listed}
          aria-controls={listId}
          aria-activedescendant={listed && active >= 0 ? optionId(active) : undefined}
          placeholder="Search nodes ( / )"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(-1);
          }}
          onKeyDown={onKeyDown}
        />
        {listed && (
          <ul id={listId} role="listbox" aria-label="Matching nodes" className={styles.results}>
            {hits.map((hit, i) => (
              <li
                key={hit.key}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                className={styles.result}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => select(hit)}
                onKeyDown={(event) => {
                  // Options are reached through the combobox (aria-activedescendant),
                  // not focused; this only serves a screen reader's own activation.
                  if (event.key !== "Enter" && event.key !== " ") return;
                  event.preventDefault();
                  select(hit);
                }}
              >
                {hit.label}
              </li>
            ))}
          </ul>
        )}
        {searching && hits.length === 0 && (
          <output className={styles.noResults}>No matching nodes.</output>
        )}
      </div>

      <MultiSelect
        legend="File type"
        values={options.fileTypes}
        selected={filter.fileTypes}
        display={(v) => (v === "" ? "(no file type)" : v)}
        onToggle={(v) => onFilterChange({ ...filter, fileTypes: toggled(filter.fileTypes, v) })}
      />
      <MultiSelect
        legend="Relation"
        values={options.relations}
        selected={filter.relations}
        display={(v) => (v === "" ? "(no relation)" : v)}
        onToggle={(v) => onFilterChange({ ...filter, relations: toggled(filter.relations, v) })}
      />

      <span className={styles.switch}>
        <Toggle
          checked={filter.showUncertain}
          aria-labelledby={switchLabelId}
          onChange={(next) => onFilterChange({ ...filter, showUncertain: next })}
        />
        <span id={switchLabelId}>Show INFERRED and AMBIGUOUS links</span>
      </span>
    </div>
  );
}
