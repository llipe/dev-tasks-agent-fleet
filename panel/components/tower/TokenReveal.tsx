"use client";

import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/Button";
import { CopyIcon } from "@/components/icons";
import { towerLoginLine } from "@/lib/tower/ui";

import { useModalFocus } from "./useModalFocus";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — the show-once tower token (D-11), the `SecretReveal` pattern
 * of `/DESIGN.md` §5.9.2. The token exists only in the parent's state while
 * this dialog is open; closing drops it, and nothing can fetch it again: rotate
 * to get a new one. Only the explicit button closes it — no Escape, no
 * backdrop click — so the token can't be lost by accident. It is a true modal
 * (`useModalFocus`): focus is trapped inside and the page behind is inert, so
 * nothing on the page (rotate included) is reachable while a token is shown.
 */
export interface TokenRevealProps {
  fullName: string;
  token: string;
  origin: string;
  rotated: boolean;
  onDone: () => void;
}

export function TokenReveal({ fullName, token, origin, rotated, onDone }: TokenRevealProps) {
  const uid = useId();
  const [copied, setCopied] = useState<"token" | "line" | null>(null);
  const lineRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef);
  const line = towerLoginLine(origin, token);

  useEffect(() => {
    lineRef.current?.focus();
    lineRef.current?.select();
  }, []);

  async function copy(which: "token" | "line") {
    try {
      await navigator.clipboard.writeText(which === "token" ? token : line);
      setCopied(which);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Copy the tower token"
      >
        <header className={styles.header}>
          <h2 className={styles.title}>{rotated ? "New tower token" : "Repository registered"}</h2>
        </header>
        <div className={styles.bodyPad}>
          <p className={styles.warn}>
            Copy the token now. It won&apos;t be shown again. To get a new one later, rotate it.
          </p>
          <p className={styles.dialogBody}>
            {rotated ? (
              <>
                The old token for <strong>{fullName}</strong> no longer works. Run this line again
                on every machine that reports for it.
              </>
            ) : (
              <>
                In a clone of <strong>{fullName}</strong>, run this line once, then{" "}
                <strong>dev-tasks tower sync</strong>.
              </>
            )}
          </p>

          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${uid}-line`}>
              CLI line
            </label>
            <div className={styles.secretRow}>
              <input
                ref={lineRef}
                data-initial-focus
                id={`${uid}-line`}
                className={`${styles.input} ${styles.secretInput}`}
                value={line}
                readOnly
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => copy("line")}
                aria-label="Copy CLI line"
              >
                <CopyIcon size={14} aria-hidden="true" /> Copy
              </Button>
            </div>
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${uid}-token`}>
              Token
            </label>
            <div className={styles.secretRow}>
              <input
                id={`${uid}-token`}
                className={`${styles.input} ${styles.secretInput}`}
                value={token}
                readOnly
                autoComplete="off"
                spellCheck={false}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={() => copy("token")}
                aria-label="Copy token"
              >
                <CopyIcon size={14} aria-hidden="true" /> Copy
              </Button>
            </div>
          </div>
          <span className={styles.copied} aria-live="polite">
            {copied === "token" ? "Token copied" : copied === "line" ? "CLI line copied" : ""}
          </span>
        </div>
        <div className={styles.footer}>
          <Button variant="primary" onClick={onDone}>
            I&apos;ve stored it
          </Button>
        </div>
      </div>
    </div>
  );
}
