"use client";

import { usePathname } from "next/navigation";

import { NavItem } from "../NavItem";
import {
  AgentsIcon,
  AllRunsIcon,
  CollapseIcon,
  ControlTowerIcon,
  ExpandIcon,
  RepositoriesIcon,
  SchedulesIcon,
  WebhooksIcon,
  NotificationsIcon,
  SettingsIcon,
  SystemHealthIcon,
} from "../icons";
import { DisabledNavItem } from "./DisabledNavItem";
import { LogOutItem } from "./LogOutItem";
import styles from "./Sidebar.module.css";

/**
 * The app-shell sidebar (`/DESIGN.md` §4.1, §3.5). A labeled `<nav>` holding
 * the enabled destinations (Agents, All runs, Repositories) plus the two
 * remaining PRD §10 deferred ones (Settings, System health), rendered
 * disabled. Client component: it reads the active route and drives the
 * collapse toggle. Collapse *state* is owned by the parent AppShell so the
 * whole shell reacts to one source; this component only renders it and reports
 * toggles back up.
 *
 * The footer shows the "Log out" affordance (S-120) BELOW "System health" and
 * ABOVE "Collapse", but only when `authenticated`. Auth state arrives as a prop
 * (threaded from the authenticated layout via AppShell) — the shell stays
 * presentational and performs no auth I/O (SD2 preserved). When unauthenticated
 * the item is absent entirely.
 */
export interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  /** Whether the current request is authenticated — gates the Log out item. */
  authenticated: boolean;
}

export function Sidebar({ collapsed, onToggle, authenticated }: SidebarProps) {
  const pathname = usePathname();
  // Agents owns "/" and every "/agents/..." run-history route.
  const agentsActive = pathname === "/" || pathname.startsWith("/agents");
  // All runs (S-146) owns "/runs" and every "/runs/[id]" run-detail route —
  // Run Detail is conceptually nested under the run feed.
  const allRunsActive = pathname === "/runs" || pathname.startsWith("/runs/");
  // Repositories (S-147) owns "/repositories" and, since S-225, every
  // "/repositories/[id]" page (D-28). The trailing slash keeps "/repositoriesx" out.
  const repositoriesActive = pathname === "/repositories" || pathname.startsWith("/repositories/");
  // Schedules (S-161) owns "/schedules".
  const schedulesActive = pathname === "/schedules" || pathname.startsWith("/schedules/");
  // Webhooks (S-176) owns "/webhooks" and its endpoint pages.
  const webhooksActive = pathname === "/webhooks" || pathname.startsWith("/webhooks/");
  // Notifications (S-163) owns "/notifications".
  const notificationsActive = pathname === "/notifications";
  // Control Tower (S-226) owns "/tower" and anything under it.
  const towerActive = pathname === "/tower" || pathname.startsWith("/tower/");

  return (
    <nav
      className={`${styles.sidebar} ${collapsed ? styles.collapsed : ""}`}
      aria-label="Primary"
      data-collapsed={collapsed}
    >
      <div className={styles.brand}>
        <span className={styles.mark} aria-hidden="true">
          <span className={styles.markDot} />
        </span>
        {!collapsed && <span className={styles.brandName}>Agent Fleet</span>}
      </div>

      <div className={styles.scroll}>
        <NavItem
          href="/"
          icon={<AgentsIcon />}
          label="Agents"
          active={agentsActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/runs"
          icon={<AllRunsIcon />}
          label="All runs"
          active={allRunsActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/repositories"
          icon={<RepositoriesIcon />}
          label="Repositories"
          active={repositoriesActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/schedules"
          icon={<SchedulesIcon />}
          label="Schedules"
          active={schedulesActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/webhooks"
          icon={<WebhooksIcon />}
          label="Webhooks"
          active={webhooksActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/notifications"
          icon={<NotificationsIcon />}
          label="Notifications"
          active={notificationsActive}
          collapsed={collapsed}
        />
        <NavItem
          href="/tower"
          icon={<ControlTowerIcon />}
          label="Control Tower"
          active={towerActive}
          collapsed={collapsed}
        />
        <DisabledNavItem icon={<SettingsIcon />} label="Settings" collapsed={collapsed} />
        <DisabledNavItem icon={<SystemHealthIcon />} label="System health" collapsed={collapsed} />
      </div>

      <div className={styles.footer}>
        {authenticated && <LogOutItem collapsed={collapsed} />}
        <button
          type="button"
          className={styles.toggle}
          onClick={onToggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-pressed={collapsed}
        >
          <span className={styles.toggleIcon} aria-hidden="true">
            {collapsed ? <ExpandIcon /> : <CollapseIcon />}
          </span>
          {!collapsed && <span className={styles.toggleLabel}>Collapse</span>}
          {!collapsed && <span className={styles.toggleHint}>⌘\</span>}
        </button>
      </div>
    </nav>
  );
}
