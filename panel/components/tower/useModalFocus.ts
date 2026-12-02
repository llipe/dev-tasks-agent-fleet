"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

/**
 * S-226 (issue 494) — makes a `/tower` dialog a true modal (verifier DR-6):
 *
 * - **Initial focus** goes inside: the element marked `data-initial-focus`,
 *   else the first focusable control.
 * - **Tab and Shift+Tab cycle** within the dialog and wrap at its edges.
 * - **The background is inert**: every sibling of the dialog's overlay and of
 *   each of its ancestors, up to `<body>`, gets `inert` while it is open, so
 *   neither keyboard, pointer nor assistive technology reaches the page behind
 *   it. Only the attributes this hook set are removed on close.
 * - **Focus is restored** to the control that opened the dialog when it closes.
 *   If that control is gone (a dialog that replaced another, such as the reveal
 *   that follows the register dialog), the control focused when the dialog
 *   mounted is used instead.
 *
 * Escape handling stays with each dialog: the confirmations and the register
 * dialog close on Escape; the show-once reveal does not.
 *
 * Scoped to the tower dialogs. Other panel dialogs are a separate follow-up.
 */

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute("hidden") && el.getAttribute("aria-hidden") !== "true",
  );
}

export function useModalFocus(dialogRef: RefObject<HTMLElement | null>): void {
  // Captured during render, before this dialog's commit moves focus anywhere.
  const [opener] = useState<Element | null>(() =>
    typeof document === "undefined" ? null : document.activeElement,
  );

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const overlay = dialog.parentElement ?? dialog;

    const outside = (el: Element | null): el is HTMLElement =>
      el instanceof HTMLElement && el.isConnected && el !== document.body && !overlay.contains(el);
    const active = document.activeElement;
    const restoreTo = outside(opener) ? opener : outside(active) ? active : null;

    const madeInert: Element[] = [];
    for (
      let node: Element = overlay;
      node.parentElement && node !== document.body;
      node = node.parentElement
    ) {
      for (const sibling of Array.from(node.parentElement.children)) {
        if (sibling === node || sibling.hasAttribute("inert") || sibling.tagName === "SCRIPT") {
          continue;
        }
        sibling.setAttribute("inert", "");
        madeInert.push(sibling);
      }
    }

    const initial =
      dialog.querySelector<HTMLElement>("[data-initial-focus]") ?? focusablesIn(dialog)[0];
    initial?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      const list = focusablesIn(dialog);
      if (list.length === 0) {
        e.preventDefault();
        return;
      }
      const first = list[0]!;
      const last = list[list.length - 1]!;
      const current = document.activeElement;
      if (e.shiftKey) {
        if (current === first || !dialog.contains(current)) {
          e.preventDefault();
          last.focus();
        }
      } else if (current === last || !dialog.contains(current)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      document.removeEventListener("keydown", onKeyDown);
      for (const el of madeInert) el.removeAttribute("inert");
      if (restoreTo?.isConnected) restoreTo.focus();
    };
    // Mount-only: the dialog element and its opener are fixed for its lifetime.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
