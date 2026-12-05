import { WarningIcon } from "@/components/icons";
import { formatUtcInstant, stalenessLabelText } from "@/lib/knowledge/staleness-label";

import styles from "./StalenessLabel.module.css";

/**
 * StalenessLabel — /DESIGN.md §3.17 (S-226 / issue 520; FR-15, D-11, AC-6).
 *
 * `Updated {n} days ago · {m} commits behind`, from the server's
 * `staleness()` payload as returned. `warning` is the server's flag, never
 * re-derived here (CT-10): the threshold lives only in
 * `lib/knowledge/staleness.ts`.
 *
 * The warning is advisory (BR-5): it changes the treatment and nothing else.
 * It is never colour alone: a Warning icon and a "Stale" text tag go with the
 * `--st-timeout` tint. The `title` names the guide commit's date.
 */
export interface StalenessLabelProps {
  ageDays: number;
  commitsBehind: number;
  warning: boolean;
  /** The guide commit's committer date, ISO 8601. */
  committedAt: string;
}

export function StalenessLabel({
  ageDays,
  commitsBehind,
  warning,
  committedAt,
}: StalenessLabelProps) {
  const date = formatUtcInstant(committedAt);
  return (
    <span
      className={warning ? `${styles.label} ${styles.warning}` : styles.label}
      data-staleness-label=""
      data-warning={String(warning)}
      title={date === null ? undefined : `Guide last committed ${date}`}
    >
      {warning && (
        <>
          <WarningIcon size={13} aria-hidden="true" weight="fill" />
          <span className={styles.tag}>Stale</span>
        </>
      )}
      <span>{stalenessLabelText(ageDays, commitsBehind)}</span>
    </span>
  );
}
