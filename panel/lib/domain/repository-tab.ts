/**
 * The repository page's `?tab=` parameter (S-225 / issue 519; FR-2, D-28).
 *
 * Total and pure, shared by the server page (which reads `searchParams`) and
 * the client tabs (which write the URL). Only the exact strings `guide`,
 * `graph` and `activity` select a tab. Absent, empty, any other value — case
 * variants and surrounding whitespace included — and a repeated key
 * (`tab=graph&tab=activity`, which is not one exact value) select `guide`.
 */

export const REPOSITORY_TABS = ["guide", "graph", "activity"] as const;

export type RepositoryTab = (typeof REPOSITORY_TABS)[number];

export const DEFAULT_REPOSITORY_TAB: RepositoryTab = "guide";

function isRepositoryTab(value: string): value is RepositoryTab {
  return (REPOSITORY_TABS as readonly string[]).includes(value);
}

/** The selected tab for a raw `tab` value as Next.js hands it to a page. */
export function parseRepositoryTab(
  value: string | readonly string[] | null | undefined,
): RepositoryTab {
  const single = typeof value === "string" ? value : value?.length === 1 ? value[0] : undefined;
  return single !== undefined && isRepositoryTab(single) ? single : DEFAULT_REPOSITORY_TAB;
}
