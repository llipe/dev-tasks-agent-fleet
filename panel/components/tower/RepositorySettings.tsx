"use client";

import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/Button";
import { DeleteIcon, RotateIcon } from "@/components/icons";
import type { TowerActionResult } from "@/lib/domain/tower-repository-save";
import {
  parseTowerThresholdInput,
  towerErrorMessage,
  towerThresholdInEffect,
  type TowerRepositoryView,
} from "@/lib/tower/ui";

import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — one repository's settings (spec §10.2, D-29): the stale
 * threshold field, which shows the value in effect and where it comes from,
 * and the rotate, revoke and remove controls. The controls only report the
 * click; the parent owns the confirmations and the show-once reveal, so a
 * rotate can close an open reveal before it asks (D-51).
 */
export interface RepositorySettingsProps {
  repository: TowerRepositoryView;
  onRotate: (repository: TowerRepositoryView) => void;
  onRevoke: (repository: TowerRepositoryView) => void;
  onRemove: (repository: TowerRepositoryView) => void;
  onSaveThreshold: (
    repository: TowerRepositoryView,
    hours: number | null,
  ) => Promise<TowerActionResult>;
}

export function RepositorySettings({
  repository,
  onRotate,
  onRevoke,
  onRemove,
  onSaveThreshold,
}: RepositorySettingsProps) {
  const uid = useId();
  const { summary } = repository;
  const name = summary.full_name;
  const [value, setValue] = useState(
    summary.threshold_source === "repository" ? String(summary.stale_threshold_hours) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function save(hours: number | null) {
    setPending(true);
    setError(null);
    try {
      const res = await onSaveThreshold(repository, hours);
      if (!res.ok) setError(towerErrorMessage(res.code, "threshold"));
    } catch {
      setError(towerErrorMessage("database_error", "threshold"));
    } finally {
      setPending(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    const parsed = parseTowerThresholdInput(value);
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    void save(parsed.value);
  }

  return (
    <div className={styles.settings}>
      <form className={styles.thresholdForm} onSubmit={submit} noValidate>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${uid}-threshold`}>
            Stale after (hours)
          </label>
          <input
            id={`${uid}-threshold`}
            className={`${styles.input} ${styles.thresholdInput} ${error ? styles.invalid : ""}`}
            inputMode="numeric"
            value={value}
            placeholder={String(summary.stale_threshold_hours)}
            onChange={(e) => {
              setValue(e.target.value);
              setError(null);
            }}
            aria-invalid={error ? true : undefined}
            aria-describedby={`${uid}-effect`}
          />
        </div>
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          Save threshold
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={pending}
          onClick={() => {
            setValue("");
            void save(null);
          }}
        >
          Use default
        </Button>
        <span className={styles.hint} id={`${uid}-effect`}>
          In effect:{" "}
          <span data-testid="threshold-in-effect">{towerThresholdInEffect(summary)}</span>
        </span>
        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
      </form>

      <div className={styles.rowActions}>
        <Button
          variant="secondary"
          size="sm"
          aria-label={`Rotate token for ${name}`}
          onClick={() => onRotate(repository)}
        >
          <RotateIcon size={14} aria-hidden="true" /> Rotate token
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Revoke token for ${name}`}
          onClick={() => onRevoke(repository)}
        >
          Revoke token
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={styles.destructive}
          aria-label={`Remove ${name}`}
          onClick={() => onRemove(repository)}
        >
          <DeleteIcon size={14} aria-hidden="true" /> Remove
        </Button>
      </div>
    </div>
  );
}
