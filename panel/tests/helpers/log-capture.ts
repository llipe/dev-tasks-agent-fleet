/**
 * Captures every log line a module writes, both through an injected logger and
 * through the global `console`, so secrecy tests can assert that no sentinel
 * reaches any line (AC-9, FR-8).
 */

import { vi } from "vitest";

export type Level = "log" | "info" | "warn" | "error" | "debug";

export interface CapturedLine {
  level: Level;
  text: string;
}

export interface LogCapture {
  /** Pass as the injected logger. */
  logger: Pick<Console, "info" | "warn" | "error">;
  lines: CapturedLine[];
  /** Every captured line joined, for a single `not.toContain` check. */
  all(): string;
  restore(): void;
}

function render(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === "string") return a;
      if (a instanceof Error) return `${a.name}: ${a.message}\n${a.stack ?? ""}`;
      try {
        return JSON.stringify(a);
      } catch {
        return String(a);
      }
    })
    .join(" ");
}

export function captureLogs(): LogCapture {
  const lines: CapturedLine[] = [];
  const levels: Level[] = ["log", "info", "warn", "error", "debug"];
  const spies = levels.map((level) =>
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push({ level, text: render(args) });
    }),
  );
  const push =
    (level: Level) =>
    (...args: unknown[]) => {
      lines.push({ level, text: render(args) });
    };
  return {
    logger: { info: push("info"), warn: push("warn"), error: push("error") },
    lines,
    all: () => lines.map((l) => l.text).join("\n"),
    restore: () => spies.forEach((s) => s.mockRestore()),
  };
}
