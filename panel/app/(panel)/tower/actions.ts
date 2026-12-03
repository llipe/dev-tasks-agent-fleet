"use server";

import { createServerClient } from "@/lib/supabase/server";
import { resolveSetTowerHidden, type TowerHideResult } from "@/lib/domain/tower-hide";
import { towerHideStore, towerLifecycleStore } from "@/lib/tower/queries";
import { generateTowerToken } from "@/lib/tower/token";
import {
  resolveRegisterTowerRepository,
  resolveRemoveTowerRepository,
  resolveRevokeTowerToken,
  resolveRotateTowerToken,
  resolveSetTowerStaleThreshold,
  type RegisterTowerRepositoryResult,
  type RotateTowerTokenResult,
  type TowerActionResult,
} from "@/lib/domain/tower-repository-save";

/**
 * S-220 (#488) — the `/tower` Server Actions (spec §6.3, FR-1 to FR-4, D-29).
 * Thin `"use server"` wrappers over the pure cores in
 * `lib/domain/tower-repository-save.ts`, following `webhooks/actions.ts`. They
 * write through the service-role client (the tower tables are RLS deny-all)
 * and are reachable only with a session, because `/tower` is a `ui` route
 * behind the auth chokepoint.
 *
 * Register and rotate return the plain token ONCE, for the show-once reveal
 * (S-226). Nothing else ever returns it, and nothing here logs.
 *
 * S-230 (#498) adds hide and unhide (D-60, D-85): they set or clear one PRD's,
 * wave's or issue's own `hidden_at` and bump the repository's change marker,
 * never deleting anything. The repository id and the target's keys are
 * validated by the pure core, and the item is matched inside that repository
 * only (`public.tower_set_hidden`). Like the five above, they live only on
 * this static route (S-220 D-4).
 */

function deps() {
  return { store: towerLifecycleStore(createServerClient()), generate: generateTowerToken };
}

export async function registerTowerRepository(
  fullName: unknown,
): Promise<RegisterTowerRepositoryResult> {
  return resolveRegisterTowerRepository(fullName, deps());
}

export async function rotateTowerToken(repositoryId: unknown): Promise<RotateTowerTokenResult> {
  return resolveRotateTowerToken(repositoryId, deps());
}

export async function revokeTowerToken(repositoryId: unknown): Promise<TowerActionResult> {
  return resolveRevokeTowerToken(repositoryId, deps());
}

export async function removeTowerRepository(repositoryId: unknown): Promise<TowerActionResult> {
  return resolveRemoveTowerRepository(repositoryId, deps());
}

export async function setTowerStaleThreshold(
  repositoryId: unknown,
  hours: unknown,
): Promise<TowerActionResult> {
  return resolveSetTowerStaleThreshold(repositoryId, hours, deps());
}

export async function hideTowerItem(
  repositoryId: unknown,
  target: unknown,
): Promise<TowerHideResult> {
  return resolveSetTowerHidden(repositoryId, target, true, {
    store: towerHideStore(createServerClient()),
  });
}

export async function unhideTowerItem(
  repositoryId: unknown,
  target: unknown,
): Promise<TowerHideResult> {
  return resolveSetTowerHidden(repositoryId, target, false, {
    store: towerHideStore(createServerClient()),
  });
}
