/**
 * S-225 (issue 519) — a repository's page `/repositories/[id]` (spec §10, DESIGN.md
 * §5.6.1; D-05, D-28, DF-17, DF-24).
 *
 * Server component. Three tabs — Field guide, Dependency graph, Agent activity
 * — with the selected tab in `?tab=` (default `guide`, anything else falls back
 * to `guide`). Every panel is rendered on the server and the client tabs only
 * toggle which one is visible and rewrite the URL.
 *
 *   1. `id` must be a UUID (checked before any I/O), the row must exist and
 *      `archived_at` must be null; otherwise `notFound()`. A disabled
 *      repository (`is_enabled = false`) that is not archived renders
 *      normally: enablement governs agent invocation, not viewing (DF-24).
 *   2. In parallel (spec §11): the default branch's HEAD — then, because it
 *      needs that SHA, the field-guide staleness — and the repository's runs.
 *      A HEAD or staleness failure never fails the page: the artifact tabs show
 *      the retryable `error` state with its code and Agent activity still
 *      renders (D-30).
 *   3. Wave B: the Field guide and Graph tabs show a placeholder
 *      `ArtifactState` (`pending`) once HEAD resolves. A guide folder with no
 *      commit is already known here, so that case shows `not-present`. S-226
 *      and S-227 replace the placeholders with the viewers.
 *
 * Agent activity reuses `getFilteredRuns({repositoryId})` with no agent filter
 * and `RunHistoryRow` with the agent column on (one repository spans several
 * agents, D-28), followed by the unlinked workflow-telemetry card (FR-4).
 *
 * Nothing that reaches the client carries the installation id, a token or a key
 * ARN: the reader gets the repository fields it needs, and components get
 * strings and built run rows only (AC-9).
 *
 * Route-segment config is declared INLINE (tech.md §12): Next.js ignores
 * re-exported config, and HEAD, staleness and run status change constantly.
 */

import Link from "next/link";
import { notFound } from "next/navigation";

import { createServerClient } from "@/lib/supabase/server";
import {
  getFilteredRuns,
  getPullRequestArtifactsForRuns,
  getRepositoryById,
  getStepProgressForRuns,
} from "@/lib/supabase/queries";
import type { Json, VRunRow } from "@/lib/supabase/types";
import { resolveHead, staleness, type KnowledgeRepository } from "@/lib/knowledge/reader";
import { REPOSITORY_ID_RE } from "@/lib/knowledge/route-guards";
import { NotPresentError } from "@/lib/knowledge/errors";
import {
  artifactErrorCode,
  GUIDE_EXPECTED_PATH,
  type ArtifactStateProps,
} from "@/lib/knowledge/artifact-state";
import { parseRepositoryTab } from "@/lib/domain/repository-tab";
import { serializeRunFilter, type RunFilter } from "@/lib/domain/run-filter";
import { buildRunRows, type RunRow, type RunRowInput } from "@/lib/domain/run-row";
import { renderInstantMs } from "@/lib/time/render-instant";
import { ArtifactState } from "@/components/ArtifactState";
import { KLabel } from "@/components/KLabel";
import { RepositoryTabs } from "@/components/repositories/RepositoryTabs";
import { RunHistoryTable } from "@/components/runs/RunHistoryTable";

import styles from "./page.module.css";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/** Most recent runs listed on the tab; the rest are one link away in `/runs`. */
const ACTIVITY_PAGE_SIZE = 25;

/** FR-4 wording, pinned by spec §10 and PRD v1.3 (DF-17). Unlinked until that PRD exists. */
const TELEMETRY_PLACEHOLDER = "Workflow telemetry — not yet collected. Planned in a separate PRD.";

interface ArtifactStates {
  guide: ArtifactStateProps;
  graph: ArtifactStateProps;
}

/** HEAD, then staleness at HEAD, folded into the two tabs' states. Never rejects. */
async function loadArtifactStates(repository: KnowledgeRepository): Promise<ArtifactStates> {
  let head: string;
  try {
    head = await resolveHead(repository);
  } catch (err) {
    const failed: ArtifactStateProps = { variant: "error", code: artifactErrorCode(err) };
    return { guide: failed, graph: failed };
  }

  const graph: ArtifactStateProps = { variant: "pending", artifact: "Dependency graph", sha: head };
  try {
    // Wave B reads staleness only to learn whether a guide exists; the header
    // strip that shows it is S-226's.
    await staleness(repository, head);
    return { guide: { variant: "pending", artifact: "Field guide", sha: head }, graph };
  } catch (err) {
    if (err instanceof NotPresentError) {
      return { guide: { variant: "not-present", path: GUIDE_EXPECTED_PATH }, graph };
    }
    return { guide: { variant: "error", code: artifactErrorCode(err) }, graph };
  }
}

interface Activity {
  rows: RunRow[];
  totalCount: number;
  filter: RunFilter;
}

async function loadActivity(
  client: ReturnType<typeof createServerClient>,
  repositoryId: string,
): Promise<Activity> {
  const filter: RunFilter = {
    status: "all",
    repositoryId,
    search: null,
    agentSlug: null,
    page: 1,
  };
  const filtered = await getFilteredRuns(client, filter, ACTIVITY_PAGE_SIZE);
  const runIds = filtered.rows.map((r) => r.id);
  // Two grouped reads for the visible rows, as on `/runs` — never N+1.
  const [progress, pullRequests] = await Promise.all([
    getStepProgressForRuns(client, runIds),
    getPullRequestArtifactsForRuns(client, runIds),
  ]);
  const inputs = filtered.rows.map((row) => {
    const p = progress.get(row.id) ?? { done: 0, total: 0 };
    return toRunInput(row, p.done, p.total, pullRequests[row.id]?.url ?? null);
  });
  return { rows: buildRunRows(inputs, renderInstantMs()), totalCount: filtered.totalCount, filter };
}

/** Same mapping as `/runs`: every row carries its own agent identity. */
function toRunInput(
  row: VRunRow,
  done: number,
  total: number,
  pullRequestUrl: string | null,
): RunRowInput {
  return {
    id: row.id,
    status: row.status,
    startedAtMs: row.started_at ? Date.parse(row.started_at) : null,
    queuedAtMs: Date.parse(row.queued_at),
    finishedAtMs: row.finished_at ? Date.parse(row.finished_at) : null,
    createdAtMs: Date.parse(row.created_at),
    durationMs: row.duration_ms,
    maxRuntimeSeconds: row.max_runtime_seconds,
    graceSeconds: row.grace_seconds,
    startTimeoutSeconds: row.start_timeout_seconds,
    outcome: row.outcome,
    repositoryFullName: row.repository_full_name,
    repositoryBranch: repositoryBranch(row),
    stepsDone: done,
    stepsTotal: total,
    pullRequestUrl,
    agentName: row.agent_name,
    agentSlug: row.agent_slug,
  };
}

function repositoryBranch(row: VRunRow): string | null {
  const params = row.params;
  if (params != null && typeof params === "object" && !Array.isArray(params)) {
    const branch = (params as Record<string, Json>).branch;
    if (typeof branch === "string" && branch.length > 0) return branch;
  }
  return null;
}

export default async function RepositoryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  if (!REPOSITORY_ID_RE.test(id)) notFound();

  const client = createServerClient();
  const row = await getRepositoryById(client, id.toLowerCase());
  if (row === null || row.archived_at !== null) notFound();

  const tab = parseRepositoryTab(query.tab);
  const repository: KnowledgeRepository = {
    id: row.id,
    installation_id: row.installation_id,
    full_name: row.full_name,
    default_branch: row.default_branch,
  };

  const [artifacts, activity] = await Promise.all([
    loadArtifactStates(repository),
    loadActivity(client, row.id),
  ]);

  return (
    <main className={styles.page}>
      <nav aria-label="Breadcrumb" className={styles.crumbs}>
        <Link href="/repositories">Repositories</Link> <span aria-hidden="true">/</span>{" "}
        <span aria-current="page">{row.full_name}</span>
      </nav>
      <h1 className={styles.heading}>{row.full_name}</h1>
      <p className={styles.stat}>
        default branch {row.default_branch} · {row.is_enabled ? "enabled" : "disabled"}
      </p>

      <RepositoryTabs
        initialTab={tab}
        guide={<ArtifactState {...artifacts.guide} />}
        graph={<ArtifactState {...artifacts.graph} />}
        activity={<ActivityPanel fullName={row.full_name} activity={activity} />}
      />
    </main>
  );
}

function ActivityPanel({ fullName, activity }: { fullName: string; activity: Activity }) {
  const { rows, totalCount, filter } = activity;
  return (
    <div className={styles.activity}>
      {rows.length === 0 ? (
        <div className={styles.empty} role="status">
          <KLabel>No runs for this repository yet</KLabel>
          <p className={styles.emptyBody}>
            Runs appear here once any agent is invoked against {fullName}.
          </p>
        </div>
      ) : (
        <div className={styles.tableScroll}>
          <RunHistoryTable rows={rows} invokeHref={null} showAgentColumn />
        </div>
      )}
      {totalCount > rows.length && (
        <Link href={`/runs?${serializeRunFilter(filter).toString()}`} className={styles.more}>
          View all {totalCount} runs in All runs
        </Link>
      )}
      <section aria-label="Workflow telemetry" className={styles.telemetry}>
        <p className={styles.telemetryText}>{TELEMETRY_PLACEHOLDER}</p>
      </section>
    </div>
  );
}
