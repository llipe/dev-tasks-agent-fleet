"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { ArtifactState } from "@/components/ArtifactState";
import { Button } from "@/components/Button";
import { GUIDE_EXPECTED_PATH } from "@/lib/knowledge/artifact-state";
import { formatUtcInstant } from "@/lib/knowledge/staleness-label";

import { useSelectedRepositoryTab } from "./RepositoryTabs";
import { StalenessLabel } from "./StalenessLabel";
import styles from "./FieldGuideTab.module.css";

/**
 * The Field guide tab (S-226 / issue 520; spec §8.6, §10; FR-13, FR-14, FR-15,
 * FR-10; D-07, D-38, D-40, D-42, G-32).
 *
 * The page mints the capability at render for the server-resolved HEAD and
 * passes `src` and `exp` here (G-32). This component:
 *
 *   - mounts the frame only while the Field guide tab is shown (D-40); with
 *     another tab selected there is no `<iframe>` and so no field-guide
 *     request. Outside `RepositoryTabs` it counts as shown;
 *   - sandboxes it with scripts and popups only, `referrerpolicy="no-referrer"`
 *     and a descriptive title (D-07; the static scan in
 *     `tests/unit/static/no-same-origin.test.ts` pins the sandbox value);
 *   - shows the header strip: the short SHA linked to the commit, the guide
 *     commit's date, the staleness label and "Open full screen" through the
 *     opener, never the capability URL (D-38);
 *   - swaps the frame for a Reload control once `exp ≤ now`, matching the
 *     route's `exp > now` acceptance, including when the tab is first shown
 *     after expiry or shown again after `exp` passed while hidden. Expiry is
 *     derived from the current `exp` prop, checked on every show and by a
 *     timer at `exp`, so fresh props after Reload (`router.refresh()`, no
 *     server action) show the new frame at once;
 *   - shows `not-present` or `error` (Retry) as the page decided; never the
 *     Wave B `pending` placeholder (D-42).
 *
 * It never reads or rewrites the guide's bytes (FR-13, S-221 DR-05): the
 * browser loads the frame straight from the route.
 *
 * Commit date (DF-31, pinned here): the page reads only HEAD, staleness and
 * runs (D-40), and HEAD resolves to a SHA alone, so the date shown is the
 * guide commit's committer date from `staleness()`, labelled as such.
 */

export interface FieldGuideStaleness {
  ageDays: number;
  commitsBehind: number;
  warning: boolean;
  /** The guide commit's committer date, ISO 8601. */
  committedAt: string;
}

export interface FieldGuideReadyProps {
  state: "ready";
  repoId: string;
  fullName: string;
  /** The server-resolved HEAD SHA the frame shows. */
  sha: string;
  /** The capability frame URL minted by the page. */
  src: string;
  /** The capability's expiry, Unix seconds. */
  exp: number;
  staleness: FieldGuideStaleness;
  /** Clock in epoch ms; tests inject one. */
  now?: () => number;
}

export type FieldGuideTabProps =
  | FieldGuideReadyProps
  | { state: "not-present" }
  | { state: "error"; code: string };

const GUIDE_TAB_ID = "guide";
/** `setTimeout` takes at most a signed 32-bit delay. */
const MAX_TIMER_MS = 2_147_483_647;

const systemNow = (): number => Date.now();

export function FieldGuideTab(props: FieldGuideTabProps) {
  if (props.state === "not-present") {
    return <ArtifactState variant="not-present" path={GUIDE_EXPECTED_PATH} />;
  }
  if (props.state === "error") {
    return <ArtifactState variant="error" code={props.code} />;
  }
  return <FieldGuideViewer {...props} />;
}

function commitUrl(fullName: string, sha: string): string {
  const path = fullName.split("/").map(encodeURIComponent).join("/");
  return `https://github.com/${path}/commit/${sha}`;
}

function openerUrl(repoId: string, sha: string): string {
  return `/repositories/${encodeURIComponent(repoId)}/field-guide/open?sha=${encodeURIComponent(sha)}`;
}

/** Whether a capability that expires at `exp` (Unix seconds) is no longer accepted at `nowMs`. */
function isExpired(exp: number, nowMs: number): boolean {
  return exp <= Math.floor(nowMs / 1_000);
}

function FieldGuideViewer({
  repoId,
  fullName,
  sha,
  src,
  exp,
  staleness,
  now = systemNow,
}: FieldGuideReadyProps) {
  const selected = useSelectedRepositoryTab();
  const shown = selected === null || selected === GUIDE_TAB_ID;
  const date = formatUtcInstant(staleness.committedAt);

  return (
    <section className={styles.tab} aria-label="Field guide">
      <div className={styles.strip}>
        <a
          className={styles.sha}
          href={commitUrl(fullName, sha)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {sha.slice(0, 7)}
        </a>
        {date !== null && (
          <span className={styles.date}>
            guide committed <time dateTime={staleness.committedAt}>{date}</time>
          </span>
        )}
        <StalenessLabel {...staleness} />
        <a
          className={styles.open}
          href={openerUrl(repoId, sha)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Open full screen
        </a>
      </div>
      {shown && <GuideFrame fullName={fullName} src={src} exp={exp} now={now} />}
    </section>
  );
}

/**
 * The frame, or Reload once `exp` has passed. Rendered only while the tab is
 * shown, so the expiry check dies with a hide and is redone on every show: a
 * tab hidden while `exp` passes never re-mounts the frame with a dead
 * capability. The frame mounts only once the current `exp` has been checked
 * and found live.
 */
function GuideFrame({
  fullName,
  src,
  exp,
  now,
}: {
  fullName: string;
  src: string;
  exp: number;
  now: () => number;
}) {
  const router = useRouter();
  // The `exp` the clock was last checked for, and whether it had passed.
  const [checked, setChecked] = useState<{ exp: number; expired: boolean } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const nowMs = now();
      const expired = isExpired(exp, nowMs);
      setChecked({ exp, expired });
      if (!expired) {
        timer = setTimeout(check, Math.min(Math.max(exp * 1_000 - nowMs, 0), MAX_TIMER_MS));
      }
    };
    check();
    return () => clearTimeout(timer);
  }, [exp, now]);

  if (checked === null || checked.exp !== exp) return null;
  if (checked.expired) {
    return (
      <div className={styles.expired} role="status">
        <p className={styles.expiredText}>
          This view&apos;s access has expired. Reload to keep reading the guide.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={() => router.refresh()}>
          Reload
        </Button>
      </div>
    );
  }
  return (
    <iframe
      className={styles.frame}
      src={src}
      sandbox="allow-scripts allow-popups"
      referrerPolicy="no-referrer"
      title={`Field guide for ${fullName}`}
    />
  );
}
