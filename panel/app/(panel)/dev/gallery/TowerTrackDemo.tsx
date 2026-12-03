/**
 * Dev gallery — Control Tower track components (S-229 / issue 497, task 1.4).
 *
 * Every track state, the seven-node mode, the edge cases of the S-229 matrix
 * (all eight missing, a 1,000-character reason, gaps of seconds, days and
 * `null`), the "not reported" value and a nested hierarchy, at a narrow
 * (390px) and a wide width, for the keyboard-only walk of TC-229-19.
 *
 * Imports only the presentational `components/tower-track/` modules, never the
 * tower actions or `components/tower/` (S-220 D-4, verifier A-47).
 */
import type { ReactNode } from "react";

import { HierarchyRow } from "@/components/tower-track/HierarchyRow";
import { NotReported } from "@/components/tower-track/NotReported";
import { ResultTrack, type TrackCell } from "@/components/tower-track/ResultTrack";
import { ISSUE_STEP_NAMES, WAVE_STAGE_NAMES } from "@/components/tower-track/track-names";

const T0 = Date.parse("2026-12-02T09:00:00Z");
const cell = (
  result: TrackCell["result"],
  minutes: number,
  reason: string | null = null,
): TrackCell => ({
  result,
  observed_at: new Date(T0 + minutes * 60_000).toISOString(),
  reason,
});

const EVERY_STATE: Record<string, TrackCell | null> = {
  plan: cell("passed", 0),
  test_design: cell("skipped", 1, "docs-only change"),
  build: cell("failed", 40),
  quality_gates: cell("in_progress", 60),
  coverage_gate: cell("pending", 61),
  fidelity_audit: null,
  merged: cell("skipped", 62, null),
  shipped: cell("pending", 63),
};

const WAVE: Record<string, TrackCell | null> = {
  refine: cell("passed", 0),
  spec: cell("passed", 120),
  stories: cell("passed", 300),
  publish: cell("passed", 310),
  plan: cell("passed", 400),
  build: cell("in_progress", 900),
  audit: null,
  ship: cell("pending", 901),
};

const NO_WAVE: Record<string, TrackCell | null> = {
  plan: cell("passed", 0),
  test_design: cell("passed", 16),
  build: cell("passed", 60),
  quality_gates: cell("passed", 120),
  coverage_gate: cell("skipped", 121, "no testable change"),
  fidelity_audit: cell("passed", 180),
  merged: null,
  shipped: cell("passed", 4500),
};

const LONG_REASON = `${"the sender reported a very long reason ".repeat(26)}`.slice(0, 1000);

function Frame({ title, width, children }: { title: string; width?: string; children: ReactNode }) {
  return (
    <figure style={{ margin: "0 0 var(--space-6)", width: width ?? "100%", maxWidth: "100%" }}>
      <figcaption style={{ color: "var(--muted)", fontFamily: "var(--mono)", fontSize: "11px" }}>
        {title}
      </figcaption>
      <div style={{ border: "1px solid var(--rule)", borderRadius: "var(--radius-md)" }}>
        {children}
      </div>
    </figure>
  );
}

export function TowerTrackDemo() {
  return (
    <div style={{ width: "100%" }}>
      <Frame title="Issue steps — every state (wide)">
        <ResultTrack
          label="Issue #42 steps"
          names={ISSUE_STEP_NAMES}
          cells={EVERY_STATE}
          gapLabels={["< 1m", null, "< 1m", null, null, null, null]}
        />
      </Frame>
      <Frame title="Issue steps — every state (390px, scrolls inside)" width="390px">
        <ResultTrack
          label="Issue #42 steps, narrow"
          names={ISSUE_STEP_NAMES}
          cells={EVERY_STATE}
          gapLabels={["< 1m", null, "< 1m", null, null, null, null]}
        />
      </Frame>
      <Frame title="Wave stages">
        <ResultTrack
          label="Wave B stages"
          names={WAVE_STAGE_NAMES}
          cells={WAVE}
          gapLabels={["2h 0m", "3h 0m", "10m", "1h 30m", "8h 20m", null, null]}
        />
      </Frame>
      <Frame title="Issue with no wave — seven nodes, Merged and Shipped as one (D-69)">
        <ResultTrack
          label="Issue #51 steps"
          names={ISSUE_STEP_NAMES}
          cells={NO_WAVE}
          gapLabels={["16m", "44m", "1h 0m", "< 1m", "59m", null, "2d 1h"]}
          mergeLast
        />
      </Frame>
      <Frame title="All eight cells missing">
        <ResultTrack label="Issue #60 steps" names={ISSUE_STEP_NAMES} cells={{}} />
      </Frame>
      <Frame title="A 1,000-character skipped reason">
        <ResultTrack
          label="Issue #61 steps"
          names={ISSUE_STEP_NAMES.slice(0, 3)}
          cells={{
            plan: cell("passed", 0),
            test_design: cell("skipped", 3, LONG_REASON),
            build: null,
          }}
          gapLabels={["3m"]}
        />
      </Frame>
      <Frame title="Not reported value">
        <p style={{ margin: "var(--space-3)" }}>
          Elapsed <NotReported /> · <NotReported what="title" /> · Rework 0
        </p>
      </Frame>
      <Frame title="Hierarchy rows (repository → PRD → wave → issue)">
        <HierarchyRow name="llipe/example" defaultOpen header={<span>1 PRD · 2 issues</span>}>
          <HierarchyRow
            name="ops-console"
            defaultOpen
            header={<span>1 of 2 waves · 1 of 2 issues</span>}
          >
            <HierarchyRow
              name="Wave B"
              defaultOpen
              header={
                <ResultTrack label="Wave B stages, in tree" names={WAVE_STAGE_NAMES} cells={WAVE} />
              }
            >
              <HierarchyRow
                name="#42 Track components"
                header={
                  <ResultTrack
                    label="Issue #42 steps, in tree"
                    names={ISSUE_STEP_NAMES}
                    cells={EVERY_STATE}
                  />
                }
              />
            </HierarchyRow>
          </HierarchyRow>
        </HierarchyRow>
      </Frame>
    </div>
  );
}
