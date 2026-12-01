/**
 * S-221 (#489) — the names of the tower ingestion contract, version 1.
 *
 * The panel knows the names of the issue steps and wave stages, in order, and
 * none of the rules that decide their results (D-20). The lists are the
 * literal keys of spec §5.2 (D-49) and match the `tower.cells_valid` check
 * constraints of `20261201120000_tower_schema.sql` (S-219).
 *
 * Pure constants: importable from server code, client code and tests.
 */

/** Issue steps, in ladder order. An issue with no wave omits `merged`. */
export const ISSUE_STEP_KEYS = [
  "plan",
  "test_design",
  "build",
  "quality_gates",
  "coverage_gate",
  "fidelity_audit",
  "merged",
  "shipped",
] as const;
export type IssueStepKey = (typeof ISSUE_STEP_KEYS)[number];

/** Wave stages, in ladder order. */
export const WAVE_STAGE_KEYS = [
  "refine",
  "spec",
  "stories",
  "publish",
  "plan",
  "build",
  "audit",
  "ship",
] as const;
export type WaveStageKey = (typeof WAVE_STAGE_KEYS)[number];

/** The five results of a step or stage cell (D-08, D-31). */
export const CELL_RESULTS = ["passed", "failed", "skipped", "in_progress", "pending"] as const;
export type CellResult = (typeof CELL_RESULTS)[number];

/** What a cell's evidence points at. */
export const EVIDENCE_KINDS = ["file", "pull_request", "gate", "issue"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** The two kinds of push. */
export const PUSH_KINDS = ["snapshot", "event"] as const;
export type PushKind = (typeof PUSH_KINDS)[number];

/** The seven event kinds, in the order of the spec §6.1 table. */
export const TOWER_EVENT_KINDS = [
  "step_result",
  "stage_result",
  "block_raised",
  "block_cleared",
  "pull_request_linked",
  "changes_requested",
  "session_ended",
] as const;
export type TowerEventKind = (typeof TOWER_EVENT_KINDS)[number];

/** A PRD's roadmap status. */
export const ROADMAP_STATUSES = ["not_started", "in_progress", "done"] as const;
export type RoadmapStatus = (typeof ROADMAP_STATUSES)[number];

/** An issue's recorded coverage gate. */
export const COVERAGE_GATE_VALUES = ["PASS", "FAIL", "SKIPPED"] as const;
export type CoverageGateValue = (typeof COVERAGE_GATE_VALUES)[number];

/** The state of a lanes registry read (D-10, D-18). */
export const LANES_STATUSES = ["ok", "unreadable"] as const;
export type LanesStatus = (typeof LANES_STATUSES)[number];
