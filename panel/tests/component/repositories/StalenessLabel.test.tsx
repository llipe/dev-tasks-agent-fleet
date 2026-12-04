import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { StalenessLabel } from "@/components/repositories/StalenessLabel";

/**
 * S-226 (#520) — the field-guide staleness label (Layer 2, jsdom; FR-15, D-11,
 * AC-6). Test plan §4.11.1 rows SL-01…SL-08; TC-226-06, -07, -08, -09, -10.
 *
 * The label renders `ageDays`, `commitsBehind` and `warning` exactly as the
 * server's `staleness()` returned them and never re-derives the rule (CT-10):
 * SL-03 (30 days, 100 commits) is not a warning because the server said so,
 * and SL-04/SL-05 are, for the same reason.
 *
 * DF-44 pinned here: singular `1 day` / `1 commit`; zero stays plural
 * (`0 days`, `0 commits`).
 */

const COMMITTED_AT = "2026-11-02T09:15:30Z";

const ROWS = [
  ["SL-01", 12, 3, false, "Updated 12 days ago · 3 commits behind"],
  ["SL-02", 29, 99, false, "Updated 29 days ago · 99 commits behind"],
  ["SL-03", 30, 100, false, "Updated 30 days ago · 100 commits behind"],
  ["SL-04", 31, 0, true, "Updated 31 days ago · 0 commits behind"],
  ["SL-05", 0, 101, true, "Updated 0 days ago · 101 commits behind"],
  ["SL-06", 31, 101, true, "Updated 31 days ago · 101 commits behind"],
  ["SL-07", 1, 1, false, "Updated 1 day ago · 1 commit behind"],
  ["SL-08", 0, 0, false, "Updated 0 days ago · 0 commits behind"],
] as const;

function label(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[data-staleness-label]");
  if (!el) throw new Error("no staleness label");
  return el;
}

describe("RKV TC-226-06 / -09 label text per row (§4.11.1)", () => {
  it.each(ROWS)(
    "RKV %s: %i days, %i commits → %#",
    (_row, ageDays, commitsBehind, warning, text) => {
      render(
        <StalenessLabel
          ageDays={ageDays}
          commitsBehind={commitsBehind}
          warning={warning}
          committedAt={COMMITTED_AT}
        />,
      );
      // Exact text, middle dot U+00B7 with a space either side.
      expect(screen.getByText(text, { exact: true })).toBeInTheDocument();
      expect(text).toContain(" · ");
      expect(label().textContent).not.toMatch(/NaN|undefined|-\d/);
    },
  );

  it.each([
    [Number.NaN, 2],
    [-3, 2],
    [2, Number.NaN],
    [2, -1],
  ])("RKV TC-226-09 never renders NaN or a negative number (%s, %s)", (ageDays, commitsBehind) => {
    render(
      <StalenessLabel
        ageDays={ageDays}
        commitsBehind={commitsBehind}
        warning={false}
        committedAt={COMMITTED_AT}
      />,
    );
    expect(label().textContent).not.toMatch(/NaN|undefined|-\d/);
  });
});

describe("RKV TC-226-07 treatment follows the server's warning flag", () => {
  it.each(ROWS)("RKV %s: warning=%#", (_row, ageDays, commitsBehind, warning) => {
    render(
      <StalenessLabel
        ageDays={ageDays}
        commitsBehind={commitsBehind}
        warning={warning}
        committedAt={COMMITTED_AT}
      />,
    );
    expect(label()).toHaveAttribute("data-warning", String(warning));
    if (warning) expect(label().className).toMatch(/warning/);
    else expect(label().className).not.toMatch(/warning/);
  });

  it("RKV TC-226-07 the warning class uses the DESIGN.md warning token --st-timeout", () => {
    const css = readFileSync(
      fileURLToPath(
        new URL("../../../components/repositories/StalenessLabel.module.css", import.meta.url),
      ),
      "utf8",
    );
    const block = /\.warning\s*\{([^}]*)\}/.exec(css);
    expect(block, "a .warning rule").not.toBeNull();
    expect(block![1]).toContain("var(--st-timeout)");
  });

  it("RKV TC-226-07 the server's flag wins: 45 days with warning=false renders normal", () => {
    render(
      <StalenessLabel ageDays={45} commitsBehind={0} warning={false} committedAt={COMMITTED_AT} />,
    );
    expect(label()).toHaveAttribute("data-warning", "false");
  });
});

describe("RKV TC-226-08 the warning is more than colour; the tooltip names the guide commit date", () => {
  it("RKV TC-226-08 SL-04 shows a text cue and an icon", () => {
    render(<StalenessLabel ageDays={31} commitsBehind={0} warning committedAt={COMMITTED_AT} />);
    expect(screen.getByText("Stale")).toBeInTheDocument();
    expect(label().querySelector("svg")).not.toBeNull();
    expect(label().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("RKV TC-226-08 the normal label has no stale cue", () => {
    render(
      <StalenessLabel ageDays={3} commitsBehind={0} warning={false} committedAt={COMMITTED_AT} />,
    );
    expect(screen.queryByText("Stale")).toBeNull();
    expect(label().querySelector("svg")).toBeNull();
  });

  it("RKV TC-226-08 the title names the guide's commit date in the §7.1 UTC form", () => {
    render(<StalenessLabel ageDays={31} commitsBehind={0} warning committedAt={COMMITTED_AT} />);
    expect(label()).toHaveAttribute("title", "Guide last committed 2026-11-02 09:15:30 UTC");
  });

  it("RKV TC-226-08 an unparsable commit date leaves no title rather than 'Invalid Date'", () => {
    render(
      <StalenessLabel ageDays={3} commitsBehind={0} warning={false} committedAt="not a date" />,
    );
    expect(label().getAttribute("title") ?? "").not.toMatch(/Invalid|NaN/);
  });
});
