import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import { ArtifactState, REPO_KNOWLEDGE_SKILL_URL } from "@/components/ArtifactState";

/**
 * S-225 (#519) — `ArtifactState` (Layer 2, jsdom; FR-10, spec §8.4).
 *
 * One component for every empty and error state an artifact tab can show:
 * `not-present` (names the expected path and links the `repo-knowledge`
 * skill), `too-large` (the size), `unsupported` (found and supported schema
 * versions), `malformed` (the failing JSON path) and `error` (Retry, with the
 * code in small print). Wave B adds `pending`, the placeholder the Field guide
 * and Graph tabs show until S-226/S-227 ship their viewers.
 *
 * TC-225-12, TC-225-13.
 */

afterEach(() => {
  refresh.mockReset();
});

describe("ArtifactState — variants (TC-225-12)", () => {
  it("not-present names the expected path and links the repo-knowledge skill", () => {
    render(<ArtifactState variant="not-present" path="docs/field-guide/index.html" />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("docs/field-guide/index.html");
    const link = within(region).getByRole("link", { name: /repo-knowledge/i });
    expect(link).toHaveAttribute("href", REPO_KNOWLEDGE_SKILL_URL);
    const url = new URL(link.getAttribute("href")!);
    expect(url.host).toBe("github.com");
    expect(url.pathname.startsWith("/llipe/dev-tasks/")).toBe(true);
    expect(url.pathname).toContain("repo-knowledge");
  });

  it("the skill link opens in a new tab without an opener or referrer (security-negative)", () => {
    render(<ArtifactState variant="not-present" path="docs/field-guide/index.html" />);
    const link = within(screen.getByRole("status")).getByRole("link", { name: /repo-knowledge/i });
    expect(link).toHaveAttribute("target", "_blank");
    // `noreferrer` implies `noopener` (HTML Living Standard, link types).
    expect(link.getAttribute("rel")?.split(/\s+/)).toContain("noreferrer");
    expect(new URL(link.getAttribute("href")!).protocol).toBe("https:");
  });

  it.each([
    { variant: "not-present" as const, path: '<img src=x onerror="alert(1)">' },
    { variant: "malformed" as const, path: "<script>alert(1)</script>" },
    { variant: "error" as const, code: '"><svg onload=alert(1)>' },
  ])("renders a markup-bearing $variant value as text (security-negative)", (props) => {
    const { container } = render(<ArtifactState {...props} />);
    expect(container.querySelector("script, img, [onerror], [onload]")).toBeNull();
    const value = "path" in props ? props.path : props.code;
    expect(container.textContent).toContain(value);
  });

  it("pins the skill URL", () => {
    expect(REPO_KNOWLEDGE_SKILL_URL).toBe(
      "https://github.com/llipe/dev-tasks/blob/main/.claude/skills/repo-knowledge/SKILL.md",
    );
  });

  it("too-large shows the size in MiB and exact bytes", () => {
    render(<ArtifactState variant="too-large" bytes={15_728_641} capBytes={15_728_640} />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("15.0 MiB (15,728,641 bytes)");
    expect(region).toHaveTextContent("limit is 15.0 MiB");
  });

  it("too-large without a cap still shows the size", () => {
    render(<ArtifactState variant="too-large" bytes={2_097_152} />);
    expect(screen.getByRole("status")).toHaveTextContent("2.0 MiB (2,097,152 bytes)");
  });

  it("unsupported shows the found and supported versions", () => {
    render(<ArtifactState variant="unsupported" found={2} supported={[1]} />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Found schema version 2");
    expect(region).toHaveTextContent("supports version 1");
  });

  it("unsupported renders a non-numeric found value as text", () => {
    render(<ArtifactState variant="unsupported" found="missing" supported={[1, 2]} />);
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Found schema version missing");
    expect(region).toHaveTextContent("supports versions 1, 2");
  });

  it("malformed shows the failing path", () => {
    render(<ArtifactState variant="malformed" path="/nodes/3" />);
    expect(screen.getByRole("status")).toHaveTextContent("/nodes/3");
  });

  it("malformed with an empty path names the document root", () => {
    render(<ArtifactState variant="malformed" path="" />);
    expect(screen.getByRole("status")).toHaveTextContent("the document root");
  });

  it("error shows Retry and the code in small print", () => {
    render(<ArtifactState variant="error" code="INSTALLATION_KEY_UNAVAILABLE" />);
    const region = screen.getByRole("alert");
    expect(within(region).getByRole("button", { name: /retry/i })).toBeInTheDocument();
    const code = within(region).getByText("INSTALLATION_KEY_UNAVAILABLE");
    expect(code.tagName).toBe("SMALL");
  });

  it("pending names the artifact and the short commit", () => {
    render(
      <ArtifactState
        variant="pending"
        artifact="Field guide"
        sha="0123456789abcdef0123456789abcdef01234567"
      />,
    );
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent("Field guide");
    expect(region).toHaveTextContent("0123456");
    expect(region).not.toHaveTextContent("0123456789abcdef0123456789abcdef01234567");
  });
});

describe("ArtifactState — not-present vs error (TC-225-13)", () => {
  it("uses different heading text and role", () => {
    const { unmount } = render(
      <ArtifactState variant="not-present" path="docs/graph/graph.json" />,
    );
    const notPresentHeading = screen.getByRole("heading").textContent;
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByRole("status")).toBeInTheDocument();
    unmount();

    render(<ArtifactState variant="error" code="UPSTREAM_SERVER" />);
    const errorHeading = screen.getByRole("heading").textContent;
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(errorHeading).not.toBe(notPresentHeading);
  });

  it("not-present has no Retry", () => {
    render(<ArtifactState variant="not-present" path="docs/graph/graph.json" />);
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("only error has Retry", () => {
    const variants = [
      <ArtifactState key="a" variant="too-large" bytes={1} />,
      <ArtifactState key="b" variant="unsupported" found={2} supported={[1]} />,
      <ArtifactState key="c" variant="malformed" path="/x" />,
      <ArtifactState key="d" variant="pending" artifact="Graph" sha={null} />,
    ];
    for (const v of variants) {
      const { unmount } = render(v);
      expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
      unmount();
    }
  });

  it("Retry re-runs the server fetch (router.refresh)", () => {
    render(<ArtifactState variant="error" code="UPSTREAM_SERVER" />);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});
