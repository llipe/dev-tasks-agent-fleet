"use client";

import { useState, type ReactNode } from "react";

import { Tabs } from "@/components/Tabs";
import type { RepositoryTab } from "@/lib/domain/repository-tab";

/**
 * The repository page's three tabs (S-225 / issue 519; FR-2, D-05, D-28).
 *
 * The selected tab lives in `?tab=`. The server parses it (see
 * `parseRepositoryTab`) and renders every panel, so this component starts on
 * the server's choice and a switch only rewrites the URL with
 * `history.replaceState` — Next.js keeps `useSearchParams` in step with it — so
 * a reload keeps the tab without a server round trip per click, and switching
 * does not stack history entries. Other query parameters are kept.
 */
export interface RepositoryTabsProps {
  initialTab: RepositoryTab;
  guide: ReactNode;
  graph: ReactNode;
  activity: ReactNode;
}

export const REPOSITORY_TABS_ID_PREFIX = "repository";

export function RepositoryTabs({ initialTab, guide, graph, activity }: RepositoryTabsProps) {
  const [selected, setSelected] = useState<string>(initialTab);

  function select(id: string) {
    if (id === selected) return;
    setSelected(id);
    const url = new URL(window.location.href);
    url.searchParams.delete("tab");
    url.searchParams.set("tab", id);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }

  return (
    <Tabs
      label="Repository views"
      idPrefix={REPOSITORY_TABS_ID_PREFIX}
      selected={selected}
      onSelect={select}
      items={[
        { id: "guide", label: "Field guide", panel: guide },
        { id: "graph", label: "Dependency graph", panel: graph },
        { id: "activity", label: "Agent activity", panel: activity },
      ]}
    />
  );
}
