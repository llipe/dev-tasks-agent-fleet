"use client";

import { useId, type CSSProperties } from "react";

import { formatRelative } from "@/lib/format";
import type { TowerRepositoryView } from "@/lib/tower/ui";

import { RepositorySettings, type RepositorySettingsProps } from "./RepositorySettings";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — the Wave A list of tower repositories (spec §10.2, D-30).
 * One card per repository, from its read-contract summary (§6.2): last
 * reported (the last ACCEPTED push, D-35), the last push outcome, "pushes
 * rejected since" when rejections followed the last accepted push, pushes
 * accepted and rejected in the last day, held events (D-37), and the stale
 * flag. A repository with no accepted push shows the next CLI step instead of
 * a time (FR-32). Cards wrap, so the list fits a narrow viewport.
 *
 * Everything shown comes from the summary as text: no field is rendered as
 * markup. Times are relative to the server's clock (`nowMs`), with the exact
 * instant in `title`, so the first render hydrates without a mismatch.
 */
export type RepositoryListProps = {
  repositories: TowerRepositoryView[];
  origin: string;
  nowMs: number;
} & Omit<RepositorySettingsProps, "repository">;

export function RepositoryList({ repositories, origin, nowMs, ...handlers }: RepositoryListProps) {
  return (
    <ul className={styles.list} aria-label="Tower repositories">
      {repositories.map((r) => (
        <li key={r.id}>
          <RepositoryCard repository={r} origin={origin} nowMs={nowMs} {...handlers} />
        </li>
      ))}
    </ul>
  );
}

function RepositoryCard({
  repository,
  origin,
  nowMs,
  ...handlers
}: { repository: TowerRepositoryView; origin: string; nowMs: number } & Omit<
  RepositorySettingsProps,
  "repository"
>) {
  const uid = useId();
  const s = repository.summary;
  const url = origin.replace(/\/+$/, "") || "<panel-url>";

  return (
    <article className={styles.card} aria-labelledby={`${uid}-name`}>
      <div className={styles.cardHead}>
        <h2 className={styles.name} id={`${uid}-name`}>
          {s.full_name}
        </h2>
        {s.stale && (
          <span
            className={styles.pill}
            style={{ "--st-color": "var(--st-timeout)" } as CSSProperties}
          >
            <span className={styles.dot} aria-hidden="true" />
            stale
          </span>
        )}
      </div>

      <dl className={styles.stats}>
        {s.last_accepted_at !== null && (
          <div className={styles.stat}>
            <dt>Last reported</dt>
            <dd data-testid="last-reported" title={s.last_accepted_at}>
              {formatRelative(s.last_accepted_at, nowMs)}
            </dd>
          </div>
        )}
        {s.last_push_outcome !== null && (
          <div className={styles.stat}>
            <dt>Last push</dt>
            <dd data-testid="last-outcome">{s.last_push_outcome}</dd>
          </div>
        )}
        {s.rejected_since !== null && (
          <div className={`${styles.stat} ${styles.rejected}`}>
            <dt>Pushes rejected since</dt>
            <dd data-testid="rejected-since" title={s.rejected_since}>
              {formatRelative(s.rejected_since, nowMs)}
            </dd>
          </div>
        )}
        <div className={styles.stat}>
          <dt>Last day</dt>
          <dd data-testid="pushes-last-day">
            {s.pushes_last_day.accepted} accepted · {s.pushes_last_day.rejected} rejected
          </dd>
        </div>
        <div className={styles.stat}>
          <dt>Held events</dt>
          <dd data-testid="held-events">{s.held_events}</dd>
        </div>
      </dl>

      {s.last_accepted_at === null && (
        <div className={styles.empty}>
          <p className={styles.emptyBody}>
            No accepted push yet. In a clone of this repository, run the line shown when it was
            registered (rotate the token if you no longer have it), then sync:
          </p>
          <code className={styles.code}>
            dev-tasks tower login --url {url} --token &lt;token&gt;
          </code>
          <code className={styles.code}>dev-tasks tower sync</code>
        </div>
      )}

      <RepositorySettings repository={repository} {...handlers} />
    </article>
  );
}
