import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { Sidebar } from "@/components/shell/Sidebar";

/**
 * Component tests for the sidebar's "All runs" (Story S-146, issue #206,
 * FR14) and "Repositories" (Story S-147, issue #207, FR18) destinations.
 *
 * `AppShell.test.tsx` already covers the sidebar's general structure/collapse
 * behavior; this file focuses on the regression the test-plan §5.6 calls out
 * explicitly: exactly "All runs" and "Repositories" flip from a non-link
 * `DisabledNavItem` to a real `NavItem` — "Settings" and "System health" stay
 * disabled (their own stories are not in scope here), so a future change
 * doesn't silently enable all four at once.
 */

let pathname = "/";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
}));

function renderSidebar() {
  return render(<Sidebar collapsed={false} onToggle={() => {}} authenticated={false} />);
}

describe("Sidebar — All runs is a live link (S-146, FR14)", () => {
  it("renders 'All runs' as a real link to /runs, not a DisabledNavItem", () => {
    pathname = "/";
    renderSidebar();
    const link = screen.getByRole("link", { name: /all runs/i });
    expect(link).toHaveAttribute("href", "/runs");
    expect(link).not.toHaveAttribute("aria-disabled");
  });

  it("marks 'All runs' active when the current route is /runs", () => {
    pathname = "/runs";
    renderSidebar();
    expect(screen.getByRole("link", { name: /all runs/i })).toHaveAttribute("aria-current", "page");
  });

  it("marks 'All runs' active on a run-detail route too (/runs/[id])", () => {
    pathname = "/runs/01J8XQ2F3K4M5N6P7Q8R9S0T1U";
    renderSidebar();
    expect(screen.getByRole("link", { name: /all runs/i })).toHaveAttribute("aria-current", "page");
  });

  it("keeps Settings and System health disabled (only 'All runs' and 'Repositories' flip)", () => {
    pathname = "/";
    renderSidebar();
    for (const label of ["Settings", "System health"]) {
      expect(screen.queryByRole("link", { name: new RegExp(label, "i") })).toBeNull();
      expect(screen.getByLabelText(new RegExp(`${label} — not available`, "i"))).toHaveAttribute(
        "aria-disabled",
        "true",
      );
    }
  });
});

describe("Sidebar — Repositories is a live link (S-147, FR18)", () => {
  it("renders 'Repositories' as a real link to /repositories, not a DisabledNavItem", () => {
    pathname = "/";
    renderSidebar();
    const link = screen.getByRole("link", { name: /repositories/i });
    expect(link).toHaveAttribute("href", "/repositories");
    expect(link).not.toHaveAttribute("aria-disabled");
  });

  it("marks 'Repositories' active when the current route is /repositories", () => {
    pathname = "/repositories";
    renderSidebar();
    expect(screen.getByRole("link", { name: /repositories/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("does not mark 'Repositories' active on an unrelated route", () => {
    pathname = "/runs";
    renderSidebar();
    expect(screen.getByRole("link", { name: /repositories/i })).not.toHaveAttribute("aria-current");
  });
});

describe("Sidebar — Webhooks (S-176, #321)", () => {
  it("is a live link to /webhooks, placed right after Schedules", () => {
    pathname = "/";
    renderSidebar();
    const link = screen.getByRole("link", { name: /webhooks/i });
    expect(link).toHaveAttribute("href", "/webhooks");
    const labels = screen.getAllByRole("link").map((l) => l.textContent?.trim());
    expect(labels.indexOf("Webhooks")).toBe(labels.indexOf("Schedules") + 1);
  });

  it.each(["/webhooks", "/webhooks/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f"])(
    "is active on %s",
    (p) => {
      pathname = p;
      renderSidebar();
      expect(screen.getByRole("link", { name: /webhooks/i })).toHaveAttribute(
        "aria-current",
        "page",
      );
    },
  );

  it("is not active on /api/webhooks-like or unrelated routes", () => {
    pathname = "/webhooksx";
    renderSidebar();
    expect(screen.getByRole("link", { name: /webhooks/i })).not.toHaveAttribute("aria-current");
  });
});

describe("Sidebar — Control Tower (S-226, #494)", () => {
  it("TC-226-01: is a live link to /tower, marked current on /tower", () => {
    pathname = "/";
    renderSidebar();
    const link = screen.getByRole("link", { name: /control tower/i });
    expect(link).toHaveAttribute("href", "/tower");
    expect(link).not.toHaveAttribute("aria-current");
    const labels = screen.getAllByRole("link").map((l) => l.textContent?.trim());
    expect(labels.indexOf("Control Tower")).toBe(labels.indexOf("Notifications") + 1);
  });

  it.each(["/tower", "/tower/acme/console"])("TC-226-01: is current on %s", (p) => {
    pathname = p;
    renderSidebar();
    expect(screen.getByRole("link", { name: /control tower/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it("is not current on /towerx", () => {
    pathname = "/towerx";
    renderSidebar();
    expect(screen.getByRole("link", { name: /control tower/i })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("TC-226-02: collapsed, it is still reachable by name and by keyboard", () => {
    pathname = "/";
    render(<Sidebar collapsed onToggle={() => {}} authenticated={false} />);
    const link = screen.getByRole("link", { name: /control tower/i });
    expect(link).toHaveAttribute("href", "/tower");
    link.focus();
    expect(link).toHaveFocus();
    expect(link).not.toHaveAttribute("tabindex", "-1");
  });
});

describe("Sidebar — Repositories is active by prefix (S-225, TC-225-02)", () => {
  it.each([
    "/repositories",
    "/repositories/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f",
    "/repositories/3f9b1c2e-8a4d-4c6b-9e1f-2a3b4c5d6e7f?tab=graph",
  ])("is active on %s", (p) => {
    pathname = p;
    renderSidebar();
    expect(screen.getByRole("link", { name: /repositories/i })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });

  it.each(["/runs", "/repositoriesx", "/"])("is not active on %s", (p) => {
    pathname = p;
    renderSidebar();
    expect(screen.getByRole("link", { name: /repositories/i })).not.toHaveAttribute("aria-current");
  });
});
