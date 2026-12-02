"use client";

import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/Button";
import type { RegisterTowerRepositoryResult } from "@/lib/domain/tower-repository-save";
import { checkTowerRepositoryName, towerErrorMessage } from "@/lib/tower/ui";

import { useModalFocus } from "./useModalFocus";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — "Register repository" (spec §10.2). One `owner/name` input,
 * checked in the browser with the same function the action runs, and again by
 * the action. An uppercase name is shown normalized before submit (D-50). A
 * double submit sends one request (D-51): a ref guards the in-flight call and
 * the button is disabled while it runs. Every typed failure gets its own
 * message; `ok` hands the result (with the one-time token) to the parent.
 * Modal through `useModalFocus`: focus trapped, background inert, focus
 * restored to the opener on cancel.
 */
export type RegisteredRepository = Extract<RegisterTowerRepositoryResult, { ok: true }>;

export interface RegisterRepositoryDialogProps {
  onClose: () => void;
  onSubmit: (fullName: string) => Promise<RegisterTowerRepositoryResult>;
  onRegistered: (result: RegisteredRepository) => void;
}

export function RegisterRepositoryDialog({
  onClose,
  onSubmit,
  onRegistered,
}: RegisterRepositoryDialogProps) {
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  useModalFocus(formRef);
  const inFlight = useRef(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const check = checkTowerRepositoryName(value);
  const normalizedHint = check.ok && check.name !== value.trim() ? check.name : null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (inFlight.current) return;
    const c = checkTowerRepositoryName(value);
    if (!c.ok) {
      setError(c.message);
      return;
    }
    inFlight.current = true;
    setPending(true);
    setError(null);
    try {
      const res = await onSubmit(c.name);
      if (res.ok) {
        onRegistered(res);
        return;
      }
      setError(towerErrorMessage(res.code, "register"));
    } catch {
      setError(towerErrorMessage("database_error", "register"));
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  return (
    <div className={styles.overlay}>
      <form
        ref={formRef}
        className={styles.dialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${uid}-title`}
        onSubmit={submit}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !pending) onClose();
        }}
        noValidate
      >
        <header className={styles.header}>
          <h2 className={styles.title} id={`${uid}-title`}>
            Register repository
          </h2>
        </header>
        <div className={styles.bodyPad}>
          {error && (
            <p className={styles.banner} role="alert">
              {error}
            </p>
          )}
          <div className={styles.field}>
            <label className={styles.label} htmlFor={`${uid}-name`}>
              Repository
            </label>
            <input
              ref={inputRef}
              data-initial-focus
              id={`${uid}-name`}
              className={`${styles.input} ${error ? styles.invalid : ""}`}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              placeholder="owner/name"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              aria-describedby={`${uid}-hint`}
            />
            <span className={styles.hint} id={`${uid}-hint`}>
              {normalizedHint
                ? `Registers as ${normalizedHint}`
                : "The GitHub owner/name. A token for it is shown once, next."}
            </span>
          </div>
        </div>
        <div className={styles.footer}>
          <Button type="button" variant="ghost" size="sm" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={pending} aria-busy={pending}>
            {pending ? "Registering…" : "Register"}
          </Button>
        </div>
      </form>
    </div>
  );
}
