"use client";

import type { ComponentPropsWithoutRef } from "react";
import Markdown, { type Components, type UrlTransform } from "react-markdown";

import type { GraphSuccess } from "@/lib/knowledge/graph-client";

import styles from "./GraphViewer.module.css";

/**
 * The graph report side panel (S-228 / issue 522; story AC5; FR-20; D-41;
 * spec §8.5 "Report"; DF-32 pinned here). Shown while no node is focused.
 *
 * `GRAPH_REPORT.md` comes from the repository, so it is untrusted:
 *
 *   - It renders through react-markdown, which builds React elements; there
 *     is no HTML string anywhere. Without a raw-HTML plugin, raw HTML in the
 *     report (`<script>`, `<img onerror>`, …) is shown as text.
 *   - CommonMark only (no GFM): a pipe table stays text.
 *   - Links: an `href` survives only for `http:`, `https:` and `mailto:`
 *     (case-insensitive); it then opens in a new tab with
 *     `rel="noopener noreferrer"`. Any other scheme (`javascript:`, `data:`,
 *     `vbscript:`, entity-encoded forms) and relative or fragment links
 *     render as inert text: there is no repository page to resolve them
 *     against.
 *   - Images never become elements: the panel has no CSP (D-19), so a remote
 *     image would let the report make the operator's browser call any host.
 *     The alt text is shown instead.
 *
 * With `report: null` the panel says why, from `reportOmitted`: no report in
 * the repository, too large to show, or could not be read (D-41). None of
 * these is an error state: the graph renders normally.
 */

export interface ReportPanelProps {
  report: string | null;
  reportOmitted: GraphSuccess["reportOmitted"];
}

const SAFE_URL = /^(?:https?|mailto):/i;

/** Keeps only absolute http(s) and mailto URLs; anything else drops the attribute. */
const urlTransform: UrlTransform = (url) => (SAFE_URL.test(url) ? url : null);

function ReportLink({ href, children }: ComponentPropsWithoutRef<"a">) {
  if (typeof href !== "string" || !SAFE_URL.test(href)) {
    return <span className={styles.inertLink}>{children}</span>;
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function ReportImage({ alt }: ComponentPropsWithoutRef<"img">) {
  return alt ? <span className={styles.imageAlt}>{alt}</span> : null;
}

const components: Components = {
  a: ({ href, children }) => <ReportLink href={href}>{children}</ReportLink>,
  img: ({ alt }) => <ReportImage alt={alt} />,
};

const OMITTED: Record<"absent" | "too_large" | "upstream_error", string> = {
  absent: "This repository has no graph report (docs/graph/GRAPH_REPORT.md).",
  too_large: "The graph report is too large to show.",
  upstream_error: "The graph report could not be read. Try again later.",
};

export function ReportPanel({ report, reportOmitted }: Readonly<ReportPanelProps>) {
  return (
    <section className={styles.panel} aria-label="Graph report">
      {report === null ? (
        <p className={styles.panelNote}>{OMITTED[reportOmitted ?? "absent"]}</p>
      ) : (
        <div className={styles.report}>
          <Markdown components={components} urlTransform={urlTransform}>
            {report}
          </Markdown>
        </div>
      )}
    </section>
  );
}
