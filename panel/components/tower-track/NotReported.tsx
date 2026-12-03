import styles from "./NotReported.module.css";

/**
 * NotReported — /DESIGN.md §3.13. The text a value the sender has not reported
 * renders as (FR-27, control-tower D-83): `not reported`, or a qualified form
 * such as `reason not reported`. Never `0`, `—` or empty. Server-safe.
 */
export interface NotReportedProps {
  /** What is missing, for the qualified form (`reason`, `title`). */
  what?: string;
}

export function NotReported({ what }: NotReportedProps) {
  return (
    <span className={styles.notReported}>{what ? `${what} not reported` : "not reported"}</span>
  );
}
