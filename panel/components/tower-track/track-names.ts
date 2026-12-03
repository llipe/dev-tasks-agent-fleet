/**
 * S-229 (issue 497) — the display names of the tower track positions (DESIGN §3.11).
 *
 * The contract keys and their order are those of `lib/tower/names.ts` (D-20: the
 * panel knows the names and none of the rules). This module only adds the
 * human labels the track draws. Pure constants: server- and client-safe.
 */
import {
  ISSUE_STEP_KEYS,
  WAVE_STAGE_KEYS,
  type IssueStepKey,
  type WaveStageKey,
} from "@/lib/tower/names";

/** One position of a track: the contract key and its visible label. */
export interface TrackName {
  key: string;
  label: string;
}

const ISSUE_STEP_LABELS: Record<IssueStepKey, string> = {
  plan: "Plan",
  test_design: "Test design",
  build: "Build",
  quality_gates: "Quality gates",
  coverage_gate: "Coverage gate",
  fidelity_audit: "Fidelity audit",
  merged: "Merged",
  shipped: "Shipped",
};

const WAVE_STAGE_LABELS: Record<WaveStageKey, string> = {
  refine: "Refine",
  spec: "Spec",
  stories: "Stories",
  publish: "Publish",
  plan: "Plan",
  build: "Build",
  audit: "Audit",
  ship: "Ship",
};

/** The eight issue steps, in ladder order (D-08). */
export const ISSUE_STEP_NAMES: readonly TrackName[] = ISSUE_STEP_KEYS.map((key) => ({
  key,
  label: ISSUE_STEP_LABELS[key],
}));

/** The eight wave stages, in ladder order (D-09). */
export const WAVE_STAGE_NAMES: readonly TrackName[] = WAVE_STAGE_KEYS.map((key) => ({
  key,
  label: WAVE_STAGE_LABELS[key],
}));
