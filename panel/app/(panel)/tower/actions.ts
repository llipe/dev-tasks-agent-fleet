"use server";

import { createServerClient } from "@/lib/supabase/server";
import { towerLifecycleStore } from "@/lib/tower/queries";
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
