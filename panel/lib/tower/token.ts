/**
 * S-220 (#488) — the Control Tower token (spec §7, D-11, D-23, D-54, D-55).
 *
 * A token is `twr_<public id>.<secret>`:
 *   - public id: 12 characters of the lowercase RFC 4648 base32 alphabet
 *     (`a-z2-7`), used to find the token row;
 *   - secret: 32 random bytes in base64url, 43 characters.
 * Only `SHA-256(secret)` is stored. The plain token is returned once, by
 * `generateTowerToken`, to the caller that shows it to the owner.
 *
 * Verification, in order (spec §7):
 *   1. parse the header with one anchored regular expression, `Bearer` matched
 *      case-sensitively; a mismatch is refused with no database call (D-54);
 *   2. look the row up by public id;
 *   3. compare the SHA-256 of the presented secret with `timingSafeEqual`
 *      against the stored hash, or against a fixed dummy hash when there is no
 *      row, so an unknown id and a wrong secret take the same path;
 *   4. refuse a revoked row only after it was compared (D-54).
 * Every refusal is the same value, `TOWER_TOKEN_REFUSED`. A repository removed
 * mid-request has no token row left (cascade), so it is refused like an
 * unknown id (D-76).
 *
 * Nothing here logs. The token, the header, the secret and its hash never
 * appear in a log line or in an error message.
 */

import "server-only";
import crypto from "node:crypto";
import { DatabaseError } from "@/lib/supabase/errors";

/** RFC 4648 base32 alphabet, lowercase (D-55). 32 symbols: one per 5 bits. */
const BASE32_LOWER = "abcdefghijklmnopqrstuvwxyz234567";
export const TOWER_TOKEN_PREFIX = "twr_";
export const TOWER_PUBLIC_ID_LENGTH = 12;
export const TOWER_SECRET_BYTES = 32;
/** `Bearer twr_` + 12 + `.` + 43. Checked before the regular expression runs. */
const HEADER_LENGTH = 7 + 4 + TOWER_PUBLIC_ID_LENGTH + 1 + 43;
/** The one anchored pattern. JavaScript's `$` without the `m` flag is end of input. */
const HEADER_RE = /^Bearer twr_([a-z2-7]{12})\.([A-Za-z0-9_-]{43})$/;

/** `last_used_at` is written at most once a minute per token (spec §7). */
export const TOWER_LAST_USED_INTERVAL_MS = 60_000;

/**
 * The fixed hash an unknown public id is compared against, so that path costs
 * one hash and one comparison like the others. No secret hashes to it.
 */
export const TOWER_DUMMY_HASH: Buffer = crypto
  .createHash("sha256")
  .update("dev-tasks tower: no token has this hash", "utf8")
  .digest();

/** The one negative result of `verifyTowerToken`, for every failure kind. */
export const TOWER_TOKEN_REFUSED: { readonly ok: false } = Object.freeze({ ok: false as const });

export interface GeneratedTowerToken {
  /** The plain token. Return it to the owner once; never store or log it. */
  token: string;
  publicId: string;
  /** SHA-256 of the secret, 32 bytes: the only part that is stored. */
  secretHash: Buffer;
}

export interface TowerTokenLookupRow {
  tokenId: string;
  repositoryId: string;
  secretHash: Uint8Array;
  revokedAt: string | null;
  lastUsedAt: string | null;
}

export type TowerTokenVerification =
  | { ok: true; repositoryId: string; tokenId: string; publicId: string }
  | { readonly ok: false };

export interface VerifyTowerTokenDeps {
  /** Find the token row by public id, or null. Throws on a database failure. */
  lookup: (publicId: string) => Promise<TowerTokenLookupRow | null>;
  /** Record use of a token; called at most once a minute per token. Failures are ignored. */
  touch?: (tokenId: string, now: Date) => Promise<void>;
  now?: () => Date;
  /** Injectable for tests; defaults to `crypto.timingSafeEqual`. */
  timingSafeEqual?: (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => boolean;
}

type RandomBytes = (n: number) => Uint8Array;

/** SHA-256 of a secret, as stored in `tower_tokens.secret_hash`. */
export function hashTowerSecret(secret: string): Buffer {
  return crypto.createHash("sha256").update(secret, "utf8").digest();
}

/** A new token. 256 % 32 = 0, so masking each byte to 5 bits is uniform. */
export function generateTowerToken(deps: { randomBytes?: RandomBytes } = {}): GeneratedTowerToken {
  const random = deps.randomBytes ?? crypto.randomBytes;
  const idBytes = random(TOWER_PUBLIC_ID_LENGTH);
  let publicId = "";
  for (let i = 0; i < TOWER_PUBLIC_ID_LENGTH; i++) {
    publicId += BASE32_LOWER[idBytes[i]! & 31];
  }
  const secret = Buffer.from(random(TOWER_SECRET_BYTES)).toString("base64url");
  return {
    token: `${TOWER_TOKEN_PREFIX}${publicId}.${secret}`,
    publicId,
    secretHash: hashTowerSecret(secret),
  };
}

/**
 * Parse an `Authorization` header. Returns null for anything but exactly
 * `Bearer twr_<12 a-z2-7>.<43 base64url>`: no surrounding whitespace, no
 * other scheme or case, no trailing newline. Length is checked first, so an
 * oversized header costs nothing.
 */
export function parseTowerAuthorization(
  header: unknown,
): { publicId: string; secret: string } | null {
  if (typeof header !== "string" || header.length !== HEADER_LENGTH) return null;
  const m = HEADER_RE.exec(header);
  return m ? { publicId: m[1]!, secret: m[2]! } : null;
}

function shouldTouch(lastUsedAt: string | null, now: Date): boolean {
  if (lastUsedAt === null) return true;
  const last = Date.parse(lastUsedAt);
  return Number.isNaN(last) || now.getTime() - last >= TOWER_LAST_USED_INTERVAL_MS;
}

/**
 * Resolve an `Authorization` header to the repository its token belongs to.
 * Never throws for a bad header; a lookup failure is rethrown as a
 * `DatabaseError` that carries no token material, so the caller can answer
 * 500 rather than 401.
 */
export async function verifyTowerToken(
  header: unknown,
  deps: VerifyTowerTokenDeps,
): Promise<TowerTokenVerification> {
  const parsed = parseTowerAuthorization(header);
  if (!parsed) return TOWER_TOKEN_REFUSED;

  let row: TowerTokenLookupRow | null;
  try {
    row = await deps.lookup(parsed.publicId);
  } catch (err) {
    const pgCode = (err as { pgCode?: string; code?: string } | null)?.pgCode;
    throw new DatabaseError("verifyTowerToken", pgCode ? { code: pgCode } : undefined);
  }

  const presented = hashTowerSecret(parsed.secret);
  const stored =
    row && row.secretHash.byteLength === presented.length ? row.secretHash : TOWER_DUMMY_HASH;
  const compare = deps.timingSafeEqual ?? crypto.timingSafeEqual;
  const equal = compare(presented, stored);

  if (!row || stored === TOWER_DUMMY_HASH || !equal || row.revokedAt !== null) {
    return TOWER_TOKEN_REFUSED;
  }

  if (deps.touch) {
    const now = deps.now?.() ?? new Date();
    if (shouldTouch(row.lastUsedAt, now)) {
      await deps.touch(row.tokenId, now).catch(() => {});
    }
  }
  return {
    ok: true,
    repositoryId: row.repositoryId,
    tokenId: row.tokenId,
    publicId: parsed.publicId,
  };
}
