import { describe, expect, it } from "vitest";
import {
  ARTIFACT_CACHE_CAP_BYTES,
  FIELD_GUIDE_FILE_CAP_BYTES,
  GRAPH_CAP_BYTES,
  GRAPH_REPORT_CAP_BYTES,
  HEAD_CACHE_TTL_MS,
  MIB,
} from "@/lib/knowledge/caps";
import { GITHUB_TIMEOUT_MS } from "@/lib/github/client";
import { GITHUB_API_VERSION, MINT_TIMEOUT_MS } from "@/lib/github/app-token";

// S-221 (#515) — TC-221-34. Caps are MiB and inclusive (spec §6.1, §6.2, §8.2;
// DF-13). RF-12: the LRU total "64 MB" is read as 64 MiB = 67,108,864 bytes.

describe("TC-221-34 cap constants (MiB, inclusive)", () => {
  it("one MiB is 1,048,576 bytes", () => {
    expect(MIB).toBe(1_048_576);
  });

  it("field-guide file cap is 5 MiB", () => {
    expect(FIELD_GUIDE_FILE_CAP_BYTES).toBe(5_242_880);
  });

  it("graph cap is 15 MiB", () => {
    expect(GRAPH_CAP_BYTES).toBe(15_728_640);
  });

  it("report cap is 1 MiB", () => {
    expect(GRAPH_REPORT_CAP_BYTES).toBe(1_048_576);
  });

  it("artifact LRU total is 64 MiB (RF-12)", () => {
    expect(ARTIFACT_CACHE_CAP_BYTES).toBe(67_108_864);
  });

  it("HEAD cache window is 60 s, GitHub timeout is 10 s on every call", () => {
    expect(HEAD_CACHE_TTL_MS).toBe(60_000);
    expect(GITHUB_TIMEOUT_MS).toBe(10_000);
    expect(MINT_TIMEOUT_MS).toBe(GITHUB_TIMEOUT_MS);
    expect(GITHUB_API_VERSION).toBe("2022-11-28");
  });
});
