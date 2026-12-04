import { readFileSync } from "node:fs";
import { join } from "node:path";

import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
}));

import { FieldGuideTab, type FieldGuideTabProps } from "@/components/repositories/FieldGuideTab";
import { RepositoryTabs } from "@/components/repositories/RepositoryTabs";
import {
  createCapabilitySigner,
  deriveCapabilityKey,
  fieldGuideCapabilityUrl,
} from "@/lib/knowledge/capability";

/**
 * S-226 (#520) — the Field guide tab (Layer 2, jsdom; FR-13, FR-14, FR-15,
 * FR-10; D-07, D-38, D-40, D-42, G-32).
 *
 * The tab gets `src` and `exp` minted by the page at render (G-32) and:
 *   - mounts the sandboxed frame only while it is shown (D-40);
 *   - shows the header strip: short SHA linked to the commit, the guide's
 *     commit date, the staleness label and "Open full screen" through the
 *     opener (never the capability URL, D-38);
 *   - swaps the frame for a Reload control once `exp ≤ now`, including when
 *     it is first shown after expiry; Reload re-renders the page with
 *     `router.refresh()` (no server action);
 *   - shows `not-present` / `error` (Retry) from the page, never `pending`.
 *
 * jsdom neither lays out nor enforces `sandbox`; S-229 checks both in a browser.
 *
 * RKV TC-226-01, -02, -05, -10, -11, -13, -14, -16, -21, -22, -23, -25.
 */

const PANEL_ROOT = join(__dirname, "../../..");
const ID = "3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const T = Date.parse("2026-12-04T12:00:00Z");
const SIGNER = createCapabilitySigner(deriveCapabilityKey("field-guide-tab-test-key"));

function minted(atMs = T) {
  const capability = SIGNER.mint(ID, SHA, atMs);
  return {
    capability,
    exp: Number(capability.slice(0, capability.indexOf("."))),
    src: fieldGuideCapabilityUrl(ID, SHA, capability),
  };
}

function readyProps(overrides: Partial<Extract<FieldGuideTabProps, { state: "ready" }>> = {}) {
  const { src, exp } = minted();
  return {
    state: "ready" as const,
    repoId: ID,
    fullName: "llipe/riel",
    sha: SHA,
    src,
    exp,
    staleness: {
      ageDays: 3,
      commitsBehind: 2,
      warning: false,
      committedAt: "2026-12-01T08:00:00Z",
    },
    ...overrides,
  };
}

function frames(): HTMLIFrameElement[] {
  return Array.from(document.querySelectorAll("iframe"));
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.setSystemTime(T);
  fetchSpy = vi.fn();
  vi.stubGlobal("fetch", fetchSpy);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  refresh.mockReset();
});

describe("RKV TC-226-01 / -02 frame attributes", () => {
  it("RKV TC-226-01 one iframe: capability src that verifies, sandbox, referrer policy, title", () => {
    const props = readyProps();
    render(<FieldGuideTab {...props} />);
    const all = frames();
    expect(all).toHaveLength(1);
    const frame = all[0]!;
    expect(frame.getAttribute("src")).toBe(props.src);
    expect(props.src).toMatch(
      new RegExp(
        `^/api/repositories/${ID}/field-guide/${SHA}/~cap\\.\\d+\\.[A-Za-z0-9_-]+/index\\.html$`,
      ),
    );
    const capability = props.src.split("/")[6]!.slice("~cap.".length);
    expect(SIGNER.verify(capability, ID, SHA, T)).toBe(true);
    expect(frame.getAttribute("sandbox")!.split(/\s+/).sort()).toEqual([
      "allow-popups",
      "allow-scripts",
    ]);
    expect(frame.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(frame).toHaveAttribute("title", "Field guide for llipe/riel");
  });

  it("RKV TC-226-02 sandbox is present, non-empty, and grants nothing else", () => {
    render(<FieldGuideTab {...readyProps()} />);
    const frame = frames()[0]!;
    const sandbox = frame.getAttribute("sandbox");
    expect(sandbox).not.toBeNull();
    expect(sandbox!.trim()).not.toBe("");
    for (const token of [
      ["allow", "same", "origin"].join("-"),
      "allow-top-navigation",
      "allow-top-navigation-by-user-activation",
      "allow-forms",
      "allow-popups-to-escape-sandbox",
      "allow-modals",
      "allow-downloads",
      "allow-storage-access-by-user-activation",
    ]) {
      expect(sandbox!.split(/\s+/)).not.toContain(token);
    }
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(frame.hasAttribute("allow")).toBe(false);
  });
});

describe("RKV TC-226-05 / -22 header strip and opener", () => {
  it("RKV TC-226-05 short SHA linked to the commit, the guide commit date, the label and Open full screen", () => {
    render(<FieldGuideTab {...readyProps()} />);
    const sha = screen.getByRole("link", { name: SHA.slice(0, 7) });
    expect(sha).toHaveAttribute("href", `https://github.com/llipe/riel/commit/${SHA}`);
    expect(sha).toHaveAttribute("target", "_blank");
    expect(sha.getAttribute("rel")?.split(/\s+/)).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
    const date = document.querySelector("time");
    expect(date).toHaveAttribute("dateTime", "2026-12-01T08:00:00Z");
    expect(date).toHaveTextContent("2026-12-01 08:00:00 UTC");
    expect(screen.getByText("Updated 3 days ago · 2 commits behind")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Open full screen" })).toBeInTheDocument();
  });

  it("RKV TC-226-22 Open full screen is the opener with target=_blank and rel noopener noreferrer", () => {
    render(<FieldGuideTab {...readyProps()} />);
    const open = screen.getByRole("link", { name: "Open full screen" });
    expect(open.getAttribute("href")).toBe(`/repositories/${ID}/field-guide/open?sha=${SHA}`);
    expect(open).toHaveAttribute("target", "_blank");
    expect(open.getAttribute("rel")?.split(/\s+/)).toEqual(
      expect.arrayContaining(["noopener", "noreferrer"]),
    );
  });

  it("RKV TC-226-22 ~cap. appears in no rendered href and no visible text, only the iframe src", () => {
    const { container } = render(<FieldGuideTab {...readyProps()} />);
    for (const el of Array.from(container.querySelectorAll("*"))) {
      for (const attr of Array.from(el.attributes)) {
        if (el.tagName === "IFRAME" && attr.name === "src") continue;
        expect(attr.value, `${el.tagName} ${attr.name}`).not.toContain("~cap.");
      }
    }
    expect(container.textContent).not.toContain("~cap.");
  });

  it("RKV TC-226-05 a repository name with odd characters is encoded into the commit link", () => {
    render(<FieldGuideTab {...readyProps({ fullName: "acme/wid gets" })} />);
    expect(screen.getByRole("link", { name: SHA.slice(0, 7) })).toHaveAttribute(
      "href",
      `https://github.com/acme/wid%20gets/commit/${SHA}`,
    );
  });
});

describe("RKV TC-226-10 staleness is advisory", () => {
  it("RKV TC-226-10 warning=true: the frame still renders, no dialog or blocking overlay", () => {
    render(
      <FieldGuideTab
        {...readyProps({
          staleness: {
            ageDays: 45,
            commitsBehind: 120,
            warning: true,
            committedAt: "2026-10-20T00:00:00Z",
          },
        })}
      />,
    );
    expect(frames()).toHaveLength(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Stale")).toBeInTheDocument();
  });
});

describe("RKV TC-226-10 no notification or toast path", () => {
  it.each([
    "components/repositories/FieldGuideTab.tsx",
    "components/repositories/StalenessLabel.tsx",
  ])("RKV TC-226-10 %s imports no notification, toast or dialog module", (file) => {
    const src = readFileSync(join(PANEL_ROOT, file), "utf8");
    const imports = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]!);
    expect(imports.length).toBeGreaterThan(0);
    for (const spec of imports) expect(spec).not.toMatch(/notif|toast|dialog|banner/i);
  });
});

describe("RKV TC-226-11 / -13 / -14 / -25 states", () => {
  it("RKV TC-226-11 not-present names docs/field-guide/index.html; no iframe, no label", () => {
    render(<FieldGuideTab state="not-present" />);
    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("data-variant", "not-present");
    expect(status).toHaveTextContent("docs/field-guide/index.html");
    expect(within(status).getByRole("link", { name: /repo-knowledge/i })).toBeInTheDocument();
    expect(frames()).toHaveLength(0);
    expect(document.querySelector("[data-staleness-label]")).toBeNull();
  });

  it("RKV TC-226-13 error shows the code and Retry; never not-present; no iframe", () => {
    render(<FieldGuideTab state="error" code="UPSTREAM_RATE_LIMITED" />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("UPSTREAM_RATE_LIMITED");
    expect(alert).not.toHaveTextContent(/not generated yet/i);
    expect(frames()).toHaveLength(0);
  });

  it("RKV TC-226-14 Retry is a named button; click and keyboard each call router.refresh() once", () => {
    render(<FieldGuideTab state="error" code="UPSTREAM_SERVER" />);
    const retry = screen.getByRole("button", { name: "Retry" });
    expect(retry.tagName).toBe("BUTTON");
    fireEvent.click(retry);
    expect(refresh).toHaveBeenCalledTimes(1);
    // A native <button> activates on Enter/Space through a click event.
    retry.focus();
    fireEvent.keyDown(retry, { key: "Enter" });
    fireEvent.click(retry);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("RKV TC-226-14 after Retry, fresh ready props from router.refresh() render the frame", () => {
    const { rerender } = render(<FieldGuideTab state="error" code="UPSTREAM_SERVER" />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    const props = readyProps();
    rerender(<FieldGuideTab {...props} />);
    expect(frames()).toHaveLength(1);
    expect(frames()[0]!.getAttribute("src")).toBe(props.src);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("RKV TC-226-25 a resolved guide renders the frame, never the pending placeholder", () => {
    render(<FieldGuideTab {...readyProps()} />);
    expect(frames()).toHaveLength(1);
    expect(document.querySelector('[data-variant="pending"]')).toBeNull();
    expect(document.body.textContent).not.toMatch(/viewer not available yet/i);
  });
});

function Page({
  initialTab,
  guide,
}: {
  initialTab: "guide" | "graph" | "activity";
  guide: React.ReactNode;
}) {
  return (
    <RepositoryTabs
      initialTab={initialTab}
      guide={guide}
      graph={<p>graph panel</p>}
      activity={<p>activity panel</p>}
    />
  );
}

describe("RKV TC-226-16 / -21 mount on show (D-40)", () => {
  it.each(["graph", "activity"] as const)(
    "RKV TC-226-16 no iframe while ?tab=%s is selected",
    (tab) => {
      render(<Page initialTab={tab} guide={<FieldGuideTab {...readyProps()} />} />);
      expect(frames()).toHaveLength(0);
    },
  );

  it("RKV TC-226-21 before the tab is shown: no iframe, no ~cap. attribute or text, no request; after: exactly one frame", () => {
    const props = readyProps();
    const { container } = render(
      <Page initialTab="activity" guide={<FieldGuideTab {...props} />} />,
    );
    const noCapability = () => {
      for (const el of Array.from(container.querySelectorAll("*"))) {
        for (const attr of Array.from(el.attributes)) expect(attr.value).not.toContain("~cap.");
      }
      expect(container.textContent).not.toContain("~cap.");
    };
    expect(frames()).toHaveLength(0);
    noCapability();

    fireEvent.click(screen.getByRole("tab", { name: "Dependency graph" }));
    expect(frames()).toHaveLength(0);
    noCapability();
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("tab", { name: "Field guide" }));
    expect(frames()).toHaveLength(1);
    expect(frames()[0]!.getAttribute("src")).toBe(props.src);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("RKV TC-226-21 switching away unmounts the frame; back mounts exactly one again", () => {
    render(<Page initialTab="guide" guide={<FieldGuideTab {...readyProps()} />} />);
    expect(frames()).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Agent activity" }));
    expect(frames()).toHaveLength(0);
    fireEvent.click(screen.getByRole("tab", { name: "Field guide" }));
    expect(frames()).toHaveLength(1);
  });
});

/**
 * Counts iframes added to the DOM while watching. Records are read with
 * `takeRecords()`: MutationObserver delivers asynchronously, and
 * `disconnect()` alone would drop the pending records.
 */
function watchIframes(): { stop: () => number } {
  const observer = new MutationObserver(() => {});
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    stop() {
      let added = 0;
      for (const r of observer.takeRecords()) {
        for (const n of Array.from(r.addedNodes)) {
          if (n instanceof Element && (n.tagName === "IFRAME" || n.querySelector("iframe"))) {
            added += 1;
          }
        }
      }
      observer.disconnect();
      return added;
    },
  };
}

describe("RKV TC-226-23 Reload once the capability has expired (D-38, G-32)", () => {
  function reload(): HTMLElement | null {
    return screen.queryByRole("button", { name: "Reload" });
  }

  it("RKV TC-226-23 (a) shown at T−1 s: no Reload; at T and after: Reload instead of the frame", () => {
    const props = readyProps();
    const expMs = props.exp * 1000;
    vi.setSystemTime(expMs - 1_000);
    render(<FieldGuideTab {...props} />);
    expect(reload()).toBeNull();
    expect(frames()).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(reload()).not.toBeNull();
    expect(frames()).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(reload()).not.toBeNull();
  });

  it("RKV TC-226-23 (b) first shown at T+5 s: Reload at once, no frame ever mounted", () => {
    const props = readyProps();
    vi.setSystemTime(props.exp * 1000 + 5_000);
    render(<Page initialTab="activity" guide={<FieldGuideTab {...props} />} />);
    fireEvent.click(screen.getByRole("tab", { name: "Field guide" }));
    expect(reload()).not.toBeNull();
    expect(frames()).toHaveLength(0);
  });

  it("RKV TC-226-23 (b) a page rendered after expiry shows Reload without ever mounting the frame", () => {
    const props = readyProps();
    vi.setSystemTime(props.exp * 1000 + 5_000);
    const watch = watchIframes();
    render(<FieldGuideTab {...props} />);
    expect(watch.stop()).toBe(0);
    expect(reload()).not.toBeNull();
  });

  it("RKV TC-226-23 (a) shown before exp, hidden while exp passes, shown again: Reload, no frame ever re-added", () => {
    const props = readyProps();
    vi.setSystemTime(props.exp * 1000 - 10_000);
    render(<Page initialTab="guide" guide={<FieldGuideTab {...props} />} />);
    expect(frames()).toHaveLength(1);

    fireEvent.click(screen.getByRole("tab", { name: "Agent activity" }));
    expect(frames()).toHaveLength(0);
    act(() => {
      vi.setSystemTime(props.exp * 1000 + 60_000);
    });

    const watch = watchIframes();
    fireEvent.click(screen.getByRole("tab", { name: "Field guide" }));
    expect(watch.stop()).toBe(0);
    expect(frames()).toHaveLength(0);
    expect(reload()).not.toBeNull();
  });

  it("RKV TC-226-23 Reload by click and by keyboard calls router.refresh() once each; no navigation", () => {
    const props = readyProps();
    vi.setSystemTime(props.exp * 1000);
    const before = window.location.href;
    render(<FieldGuideTab {...props} />);
    const button = reload()!;
    expect(button.tagName).toBe("BUTTON");
    fireEvent.click(button);
    expect(refresh).toHaveBeenCalledTimes(1);
    button.focus();
    fireEvent.keyDown(button, { key: "Enter" });
    fireEvent.click(button);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(window.location.href).toBe(before);
  });

  it("RKV TC-226-23 re-rendering with a fresh capability shows the new frame and no Reload", () => {
    const stale = readyProps();
    vi.setSystemTime(stale.exp * 1000 + 1_000);
    const { rerender } = render(<FieldGuideTab {...stale} />);
    expect(reload()).not.toBeNull();

    const fresh = minted(Date.now());
    rerender(<FieldGuideTab {...stale} src={fresh.src} exp={fresh.exp} />);
    expect(reload()).toBeNull();
    expect(frames()).toHaveLength(1);
    expect(frames()[0]!.getAttribute("src")).toBe(fresh.src);
  });

  it("RKV TC-226-23 an injected clock is honoured", () => {
    const props = readyProps();
    render(<FieldGuideTab {...props} now={() => props.exp * 1000} />);
    expect(reload()).not.toBeNull();
  });
});
