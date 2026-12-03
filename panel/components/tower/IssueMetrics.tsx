import type { ReactNode } from "react";

import { NotReported } from "@/components/tower-track/NotReported";
import { formatTowerDuration } from "@/lib/tower/format-duration";
import { towerPullRequestHref } from "@/lib/tower/links";
import {
  towerIssueElapsedSeconds,
  towerIssueTicks,
  towerIssueWaitingSeconds,
} from "@/lib/tower/metrics";
import type { Issue } from "@/lib/tower/read";

import styles from "./TowerTree.module.css";

/**
 * S-231 (issue 499) — one issue's times and counts (spec §10.3 right-hand
 * column, S-231-AC-2, FR-24–FR-26, BR-5), as a description list beside the
 * step track:
 *
 * - **Elapsed**: first seen to now, or to shipped once shipped (then final).
 * - **Waiting on you**: the closed total plus an open block's interval, frozen
 *   at `shipped_at` (D-87); "not reported" when no block was ever reported,
 *   and a duration, `< 1m` for a reported 0 (D-82), when one was (AC-14).
 * - **Rework**, **Events** (`12 ev`, DESIGN §7.3): the contract's numbers; a
 *   reported 0 is `0`.
 * - **Pull requests**: links only to `https://github.com/` (S-230-AC-8),
 *   otherwise the number as text; "none" for an empty list (a reported value).
 * - **Workflow agents**: tags; "none" for an empty list.
 *
 * `nowMs` is the page's one clock (`useTowerClock`); values that tick carry
 * `data-ticking`. Every pushed string renders as text. No tokens, models or
 * cost in Wave B (D-80).
 */
export function IssueMetrics({ issue, nowMs }: { issue: Issue; nowMs: number }) {
  const ticking = towerIssueTicks(issue);
  const elapsed = towerIssueElapsedSeconds(issue, nowMs);
  const waiting = towerIssueWaitingSeconds(issue, nowMs);

  return (
    <dl className={styles.metrics} data-testid="issue-metrics">
      <Metric name="elapsed" label="Elapsed" ticking={ticking && elapsed !== null}>
        {metricDuration(elapsed)}
      </Metric>
      <Metric
        name="waiting"
        label="Waiting on you"
        ticking={issue.shipped_at === null && issue.waiting_since !== null}
      >
        {metricDuration(waiting)}
      </Metric>
      <Metric name="rework" label="Rework">
        {String(issue.rework_count)}
      </Metric>
      <Metric name="pull-requests" label="Pull requests">
        {issue.pull_requests.length === 0
          ? "none"
          : issue.pull_requests.map((pr) => {
              const href = towerPullRequestHref(pr.url);
              return (
                <span key={pr.number} className={styles.pr}>
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.link}
                    >
                      #{pr.number}
                    </a>
                  ) : (
                    <span>#{pr.number}</span>
                  )}
                  {pr.state !== null && <span className={styles.prText}>{pr.state}</span>}
                  {pr.base !== null && <span className={styles.prText}>→ {pr.base}</span>}
                </span>
              );
            })}
      </Metric>
      <Metric name="events" label="Events">
        {`${issue.event_count} ev`}
      </Metric>
      <Metric name="workflow-agents" label="Workflow agents">
        {issue.workflow_agents.length === 0
          ? "none"
          : issue.workflow_agents.map((a, i) => (
              <span key={`${i}-${a}`} className={styles.agent} data-tag="">
                {a}
              </span>
            ))}
      </Metric>
    </dl>
  );
}

/** A duration, or the §3.13 "not reported" value for `null` (D-83). */
export function metricDuration(seconds: number | null): ReactNode {
  const text = formatTowerDuration(seconds);
  return text === null ? <NotReported /> : text;
}

/** One labelled value of a row's description list; `ticking` marks a value the clock advances. */
export function Metric({
  name,
  label,
  ticking = false,
  children,
}: {
  name: string;
  label: string;
  ticking?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={styles.metric} data-metric={name}>
      <dt className={styles.metaLabel}>{label}</dt>
      <dd className={styles.metricValue} data-ticking={ticking ? "" : undefined}>
        {children}
      </dd>
    </div>
  );
}
