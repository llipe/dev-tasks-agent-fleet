import { formatTowerDuration } from "@/lib/tower/format-duration";
import { towerWaveElapsedSeconds, towerWaveOldestOpenSeconds } from "@/lib/tower/metrics";
import type { Wave } from "@/lib/tower/read";

import { Metric, metricDuration } from "./IssueMetrics";
import styles from "./TowerTree.module.css";

/**
 * S-231 (issue 499) — one wave's rollups (spec §10.3, S-231-AC-3, FR-18):
 * elapsed (first seen to now, or to shipped), the blocked count, the age of
 * its oldest open issue ("no open issue" when none is open, D-83), and its
 * rework and pull-request totals. The sums are the read module's (D-44).
 */
export function WaveMetrics({ wave, nowMs }: { wave: Wave; nowMs: number }) {
  const elapsed = towerWaveElapsedSeconds(wave, nowMs);
  const oldest = towerWaveOldestOpenSeconds(wave, nowMs);
  return (
    <dl className={styles.metrics} data-testid="wave-metrics">
      <Metric name="elapsed" label="Elapsed" ticking={wave.shipped_at === null && elapsed !== null}>
        {metricDuration(elapsed)}
      </Metric>
      <Metric name="blocked" label="Blocked">
        {String(wave.blocked_count)}
      </Metric>
      <Metric name="oldest-open" label="Oldest open issue" ticking={oldest !== null}>
        {oldest === null ? "no open issue" : formatTowerDuration(oldest)}
      </Metric>
      <Metric name="rework" label="Rework">
        {String(wave.rework_total)}
      </Metric>
      <Metric name="pull-requests" label="Pull requests">
        {String(wave.pull_request_total)}
      </Metric>
    </dl>
  );
}
