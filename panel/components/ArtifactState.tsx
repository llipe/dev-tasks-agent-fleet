"use client";

import { useRouter } from "next/navigation";

import { Button } from "@/components/Button";
import { MIB } from "@/lib/knowledge/caps";
import type { ArtifactStateProps } from "@/lib/knowledge/artifact-state";

import styles from "./ArtifactState.module.css";

/**
 * ArtifactState — /DESIGN.md §3.12 (S-225 / issue 519; FR-10, spec §8.4).
 *
 * The one empty/error state for the Field guide and Dependency graph tabs.
 * `not-present` is an expected, actionable state (`role="status"`, no Retry):
 * it names the path the tab looks for and links the `repo-knowledge` skill that
 * generates it. `error` is a failure (`role="alert"`) with Retry, which
 * re-runs the server render (`router.refresh()`), and the stable code in small
 * print for support. The two never share a heading, so "nothing there" is never
 * mistaken for "could not look" (AC-2).
 *
 * `pending` is Wave B's placeholder for a resolved artifact whose viewer has
 * not shipped (S-226, S-227 replace it).
 *
 * Every value renders as text. Codes and paths come from the panel's own
 * routes and reader; nothing here renders an upstream body.
 */
export type { ArtifactStateProps };

/**
 * Where the `repo-knowledge` skill lives (FR-10, DF-17). Pinned by
 * `ArtifactState.test.tsx`.
 */
export const REPO_KNOWLEDGE_SKILL_URL =
  "https://github.com/llipe/dev-tasks/blob/main/.claude/skills/repo-knowledge/SKILL.md";

const numberFormat = new Intl.NumberFormat("en-US");

/** `15.0 MiB (15,728,641 bytes)`: one decimal in MiB, then the exact count. */
export function formatArtifactSize(bytes: number): string {
  return `${(bytes / MIB).toFixed(1)} MiB (${numberFormat.format(bytes)} bytes)`;
}

function formatMib(bytes: number): string {
  return `${(bytes / MIB).toFixed(1)} MiB`;
}

export function ArtifactState(props: ArtifactStateProps) {
  return props.variant === "error" ? (
    <ErrorState code={props.code} />
  ) : (
    <div className={styles.state} role="status" data-variant={props.variant}>
      <InfoBody {...props} />
    </div>
  );
}

function InfoBody(props: Exclude<ArtifactStateProps, { variant: "error" }>) {
  switch (props.variant) {
    case "not-present":
      return (
        <>
          <h2 className={styles.heading}>Not generated yet</h2>
          <p className={styles.body}>
            This repository has no <code className={styles.code}>{props.path}</code> on its default
            branch.
          </p>
          <p className={styles.body}>
            Generate it with the{" "}
            <a
              className={styles.link}
              href={REPO_KNOWLEDGE_SKILL_URL}
              target="_blank"
              rel="noreferrer"
            >
              repo-knowledge skill
            </a>
            .
          </p>
        </>
      );
    case "too-large":
      return (
        <>
          <h2 className={styles.heading}>Too large to show</h2>
          <p className={styles.body}>
            This file is {formatArtifactSize(props.bytes)}
            {props.capBytes !== undefined ? `; the limit is ${formatMib(props.capBytes)}` : ""}.
          </p>
        </>
      );
    case "unsupported":
      return (
        <>
          <h2 className={styles.heading}>Unsupported format</h2>
          <p className={styles.body}>
            Found schema version {String(props.found)}; this panel supports{" "}
            {props.supported.length === 1 ? "version" : "versions"} {props.supported.join(", ")}.
          </p>
        </>
      );
    case "malformed":
      return (
        <>
          <h2 className={styles.heading}>Could not read this file</h2>
          <p className={styles.body}>
            Validation failed at{" "}
            {props.path === "" ? (
              "the document root"
            ) : (
              <code className={styles.code}>{props.path}</code>
            )}
            .
          </p>
        </>
      );
    case "pending":
      return (
        <>
          <h2 className={styles.heading}>{props.artifact} viewer not available yet</h2>
          <p className={styles.body}>
            {props.sha !== null && (
              <>
                The default branch is at{" "}
                <code className={styles.code}>{props.sha.slice(0, 7)}</code>.{" "}
              </>
            )}
            The viewer ships in a later release.
          </p>
        </>
      );
  }
}

function ErrorState({ code }: { code: string }) {
  const router = useRouter();
  return (
    <div className={`${styles.state} ${styles.error}`} role="alert" data-variant="error">
      <h2 className={styles.heading}>Could not load</h2>
      <p className={styles.body}>
        GitHub or the panel&apos;s credentials did not answer as expected. Try again in a moment.
      </p>
      <div className={styles.actions}>
        <Button type="button" variant="secondary" size="sm" onClick={() => router.refresh()}>
          Retry
        </Button>
        <small className={styles.errorCode}>{code}</small>
      </div>
    </div>
  );
}
