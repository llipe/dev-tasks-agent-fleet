"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/Button";
import { KLabel } from "@/components/KLabel";
import { NewScheduleIcon } from "@/components/icons";
import {
  registerTowerRepository,
  removeTowerRepository,
  revokeTowerToken,
  rotateTowerToken,
  setTowerStaleThreshold,
} from "@/app/(panel)/tower/actions";
import {
  TOKEN_PLACEHOLDER,
  towerErrorMessage,
  towerLoginLine,
  type TowerRepositoryView,
} from "@/lib/tower/ui";

import { RegisterRepositoryDialog } from "./RegisterRepositoryDialog";
import { RepositoryList } from "./RepositoryList";
import { TokenReveal } from "./TokenReveal";
import { useModalFocus } from "./useModalFocus";
import styles from "./Tower.module.css";

/**
 * S-226 (issue 494) — the client controller for `/tower` (spec §10.2, D-30). Owns
 * the register dialog, the rotate/revoke/remove confirmations, the result
 * banners and the show-once token. Every mutation ends in `router.refresh()`:
 * the server re-reads the list, with no optimistic edits.
 *
 * The plain token returned by register or rotate is held in `reveal` state
 * only while the reveal dialog is open (D-11). Dismissing sets it to null.
 * Asking to rotate while a reveal is open closes the reveal first (D-51), so
 * two tokens are never on screen and the earlier one is gone from the DOM.
 *
 * Imported only by the static `app/(panel)/tower/page.tsx` (S-220 verifier
 * D-4): the tower actions must never sit in the shared layout's or a
 * dynamic-segment page's worker.
 */
export interface TowerClientProps {
  repositories: TowerRepositoryView[];
  origin: string;
  nowMs: number;
}

type Reveal = { fullName: string; token: string; rotated: boolean };
type Confirming = { kind: "rotate" | "revoke" | "remove"; repository: TowerRepositoryView };

export function TowerClient({ repositories, origin, nowMs }: TowerClientProps) {
  const router = useRouter();
  const [registering, setRegistering] = useState(false);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ask = useCallback((kind: Confirming["kind"], repository: TowerRepositoryView) => {
    // D-51: never two tokens on screen — an open reveal closes first.
    setReveal(null);
    setAlert(null);
    setNotice(null);
    setConfirming({ kind, repository });
  }, []);

  async function run(c: Confirming) {
    setConfirming(null);
    setBusy(true);
    const name = c.repository.summary.full_name;
    try {
      if (c.kind === "rotate") {
        const res = await rotateTowerToken(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "rotate"));
        else setReveal({ fullName: name, token: res.token, rotated: true });
      } else if (c.kind === "revoke") {
        const res = await revokeTowerToken(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "revoke"));
        else
          setNotice(
            `Token revoked for ${name}. Its pushes now return 401; rotate to issue a new token.`,
          );
      } else {
        const res = await removeTowerRepository(c.repository.id);
        if (!res.ok) setAlert(towerErrorMessage(res.code, "remove"));
        else setNotice(`${name} was removed.`);
      }
    } catch {
      setAlert(towerErrorMessage("database_error", c.kind));
    } finally {
      setBusy(false);
      router.refresh();
    }
  }

  const registerButton = (
    <Button
      variant="primary"
      onClick={() => {
        setAlert(null);
        setNotice(null);
        setRegistering(true);
      }}
    >
      <NewScheduleIcon size={14} aria-hidden="true" /> Register repository
    </Button>
  );

  return (
    <>
      <div className={styles.actionsBar}>{registerButton}</div>
      <p className={styles.note}>
        The PRD, wave and issue hierarchy arrives with the next wave. For now this page registers
        repositories, issues their tokens and shows what they report.
      </p>
      {alert && (
        <p className={styles.banner} role="alert">
          {alert}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}

      {repositories.length === 0 ? (
        <div className={styles.empty} data-testid="tower-empty">
          <KLabel>Control Tower</KLabel>
          <p className={styles.emptyBody}>
            No repository reports here yet. Register a repository to get its token, then run these
            in a clone of it:
          </p>
          <code className={styles.code}>{towerLoginLine(origin, TOKEN_PLACEHOLDER)}</code>
          <code className={styles.code}>dev-tasks tower sync</code>
          {registerButton}
        </div>
      ) : (
        <RepositoryList
          repositories={repositories}
          origin={origin}
          nowMs={nowMs}
          onRotate={(r) => ask("rotate", r)}
          onRevoke={(r) => ask("revoke", r)}
          onRemove={(r) => ask("remove", r)}
          onSaveThreshold={async (r, hours) => {
            const res = await setTowerStaleThreshold(r.id, hours);
            if (res.ok) router.refresh();
            return res;
          }}
        />
      )}

      {registering && (
        <RegisterRepositoryDialog
          onClose={() => setRegistering(false)}
          onSubmit={(name) => registerTowerRepository(name)}
          onRegistered={(res) => {
            setRegistering(false);
            setReveal({ fullName: res.fullName, token: res.token, rotated: false });
            router.refresh();
          }}
        />
      )}

      {confirming && (
        <ConfirmDialog
          confirming={confirming}
          busy={busy}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void run(confirming)}
        />
      )}

      {reveal && (
        <TokenReveal
          fullName={reveal.fullName}
          token={reveal.token}
          origin={origin}
          rotated={reveal.rotated}
          onDone={() => {
            setReveal(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}

const CONFIRM: Record<
  Confirming["kind"],
  { label: string; title: string; button: string; body: (name: string) => ReactNode }
> = {
  rotate: {
    label: "Rotate token",
    title: "Rotate the token?",
    button: "Rotate token",
    body: (name) => (
      <>
        The current token for <strong>{name}</strong> stops working immediately. The new one is
        shown once; run its <strong>dev-tasks tower login</strong> line on every machine that
        reports for it.
      </>
    ),
  },
  revoke: {
    label: "Revoke token",
    title: "Revoke the token?",
    button: "Revoke token",
    body: (name) => (
      <>
        The token for <strong>{name}</strong> stops working immediately and its pushes return 401.
        The repository and its reported data are kept. Rotate later to issue a new token.
      </>
    ),
  },
  remove: {
    label: "Remove repository",
    title: "Remove the repository?",
    button: "Remove repository",
    body: (name) => (
      <>
        <strong>{name}</strong> is deleted from the Control Tower with its token and all its
        reported data: PRDs, waves, issues, events and push history. Its pushes return 401. This
        cannot be undone; registering it again starts empty.
      </>
    ),
  },
};

function ConfirmDialog({
  confirming,
  busy,
  onCancel,
  onConfirm,
}: {
  confirming: Confirming;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const c = CONFIRM[confirming.kind];
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(dialogRef);
  return (
    <div className={styles.overlay}>
      <div
        ref={dialogRef}
        className={styles.dialog}
        role="alertdialog"
        aria-modal="true"
        aria-label={c.label}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
        }}
      >
        <header className={styles.header}>
          <h2 className={styles.title}>{c.title}</h2>
        </header>
        <div className={styles.bodyPad}>
          <p className={styles.dialogBody}>{c.body(confirming.repository.summary.full_name)}</p>
        </div>
        <div className={styles.footer}>
          <Button variant="ghost" size="sm" onClick={onCancel} data-initial-focus>
            Cancel
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className={confirming.kind === "rotate" ? undefined : styles.destructive}
            onClick={onConfirm}
            disabled={busy}
          >
            {c.button}
          </Button>
        </div>
      </div>
    </div>
  );
}
