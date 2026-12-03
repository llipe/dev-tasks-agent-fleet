/**
 * S-230 (#498) — the `/tower` URL state (S-230-AC-7, D-85): which hierarchy
 * rows are open, and which repositories show their hidden items, kept in the
 * query so a reload, a history move or a shared link opens the same tree.
 *
 *   ?open=<row id>&open=<row id>&show_hidden=<owner/name>
 *
 * A row id is a kind letter and the row's contract keys, each escaped, joined
 * by `~` (`r~acme%2Fconsole`, `w~acme%2Fconsole~ops-console~Wave%20A`). The
 * serializer sorts both lists, so equal states give equal URLs. The parser
 * ignores what it does not own: unknown parameters, malformed or overlong
 * ids, a `show_hidden` value that is not a repository name (`true`, `TRUE`,
 * empty). Unknown parameters are kept when the state is written back.
 *
 * S-233 (#501) adds each repository's scope (S-233-AC-3, FR-28): Recent, the
 * default, or Everything, as `scope=<owner/name>~all` for each repository on
 * Everything. Recent is never written. Only `recent` and `all`, lowercase, are
 * values; anything else (`ALL`, `everything`, an empty value, a value with no
 * repository) is ignored, so it reads as Recent, and a repository named more
 * than once is ambiguous and reads as Recent too. The tree request is built
 * from the parsed scope, so it never carries a value the endpoint would
 * refuse with 400 (EC-60).
 *
 * Client-safe and pure: no I/O, no `window`.
 */

import {
  TOWER_REPOSITORY_NAME,
  TOWER_REPOSITORY_NAME_MAX,
} from "@/lib/domain/tower-repository-save";
import type { TowerScope } from "@/lib/tower/read";

export interface TowerUrlState {
  /** Row ids (`towerRowId`) of the open rows. */
  open: ReadonlySet<string>;
  /** Repository names (`owner/name`) whose tree lists hidden items. */
  showHidden: ReadonlySet<string>;
  /** S-233: repository names whose scope is Everything; absent or missing names are Recent. */
  scopeAll?: ReadonlySet<string>;
}

/** A row of the hierarchy that can be opened: a repository block, a PRD, a wave, or a group. */
export type TowerRowRef =
  | { kind: "repository"; repository: string }
  | { kind: "prd"; repository: string; prd: string }
  | { kind: "wave"; repository: string; prd: string; wave: string }
  | { kind: "no_prd"; repository: string }
  | { kind: "no_wave"; repository: string; prd: string };

export const TOWER_OPEN_PARAM = "open";
export const TOWER_SHOW_HIDDEN_PARAM = "show_hidden";
export const TOWER_SCOPE_PARAM = "scope";
/** Separates the repository from its scope in a `scope` value: `owner/name~all`. */
const SCOPE_SEPARATOR = "~";

/** At most this many open rows (and, since S-233, scoped repositories) are read from a URL; the rest are ignored. */
export const TOWER_URL_MAX_OPEN = 500;
/** The contract's cap on a PRD slug and a wave key (spec §6.1.1, `shortName`). */
const KEY_MAX = 100;

const LETTER: Record<TowerRowRef["kind"], string> = {
  repository: "r",
  prd: "p",
  wave: "w",
  no_prd: "n",
  no_wave: "v",
};
const KIND_OF: Record<string, { kind: TowerRowRef["kind"]; keys: number }> = {
  r: { kind: "repository", keys: 0 },
  p: { kind: "prd", keys: 1 },
  w: { kind: "wave", keys: 2 },
  n: { kind: "no_prd", keys: 0 },
  v: { kind: "no_wave", keys: 1 },
};

/** A stable, locale-independent order, so one state always serializes to one URL. */
const byCodeUnit = (a: string, b: string): number => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

/** `encodeURIComponent` leaves `~` alone; it is the separator, so escape it too. */
const escape = (s: string) => encodeURIComponent(s).replaceAll("~", "%7E");

function keysOf(ref: TowerRowRef): string[] {
  switch (ref.kind) {
    case "repository":
    case "no_prd":
      return [];
    case "prd":
    case "no_wave":
      return [ref.prd];
    case "wave":
      return [ref.prd, ref.wave];
  }
}

/** The id of a row, as kept in the `open` parameter. */
export function towerRowId(ref: TowerRowRef): string {
  return [LETTER[ref.kind], ref.repository, ...keysOf(ref)].map(escape).join("~");
}

const isRepositoryName = (s: string) =>
  s.length > 0 && s.length <= TOWER_REPOSITORY_NAME_MAX && TOWER_REPOSITORY_NAME.test(s);

/** The canonical id when `raw` is a well-formed row id, else null. */
function canonicalId(raw: string): string | null {
  if (raw.length === 0 || raw.length > 4 * (TOWER_REPOSITORY_NAME_MAX + 2 * KEY_MAX) + 8) {
    return null;
  }
  const parts = raw.split("~");
  const kind = KIND_OF[parts[0]!];
  if (!kind || parts.length !== 2 + kind.keys) return null;
  let decoded: string[];
  try {
    decoded = parts.slice(1).map((p) => decodeURIComponent(p));
  } catch {
    return null;
  }
  const [repository, ...keys] = decoded as [string, ...string[]];
  if (!isRepositoryName(repository)) return null;
  if (keys.some((k) => k.length === 0 || k.length > KEY_MAX)) return null;
  return [parts[0]!, repository, ...keys].map(escape).join("~");
}

/** The URL state in a query. Never throws; anything unrecognized is ignored. */
export function parseTowerUrlState(params: URLSearchParams): TowerUrlState {
  const open = new Set<string>();
  for (const raw of params.getAll(TOWER_OPEN_PARAM)) {
    if (open.size >= TOWER_URL_MAX_OPEN) break;
    const id = canonicalId(raw);
    if (id !== null) open.add(id);
  }
  const showHidden = new Set<string>();
  for (const raw of params.getAll(TOWER_SHOW_HIDDEN_PARAM)) {
    if (isRepositoryName(raw)) showHidden.add(raw);
  }
  return { open, showHidden, scopeAll: parseScopes(params.getAll(TOWER_SCOPE_PARAM)) };
}

/** The repositories on Everything in the `scope` values; see the module comment. */
function parseScopes(values: readonly string[]): Set<string> {
  const seen = new Map<string, TowerScope | null>();
  for (const raw of values) {
    if (seen.size >= TOWER_URL_MAX_OPEN) break;
    const at = raw.lastIndexOf(SCOPE_SEPARATOR);
    if (at <= 0) continue;
    const name = raw.slice(0, at);
    const value = raw.slice(at + 1);
    if (!isRepositoryName(name) || (value !== "recent" && value !== "all")) continue;
    // Named twice: ambiguous, so Recent (`null` never counts as Everything).
    seen.set(name, seen.has(name) ? null : value);
  }
  const all = new Set<string>();
  for (const [name, scope] of seen) if (scope === "all") all.add(name);
  return all;
}

/** A repository's scope in `state`: Everything only when the URL says so. */
export function towerScopeOf(state: TowerUrlState, fullName: string): TowerScope {
  return state.scopeAll?.has(fullName) ? "all" : "recent";
}

/**
 * The query for `state`, without the `?`. Parameters of `base` that this
 * module does not own are kept, in their order, before its own.
 */
export function serializeTowerUrlState(
  state: TowerUrlState,
  base: URLSearchParams = new URLSearchParams(),
): string {
  const out = new URLSearchParams();
  for (const [k, v] of base) {
    if (k !== TOWER_OPEN_PARAM && k !== TOWER_SHOW_HIDDEN_PARAM && k !== TOWER_SCOPE_PARAM) {
      out.append(k, v);
    }
  }
  for (const id of [...state.open].sort(byCodeUnit)) out.append(TOWER_OPEN_PARAM, id);
  for (const name of [...state.showHidden].sort(byCodeUnit))
    out.append(TOWER_SHOW_HIDDEN_PARAM, name);
  for (const name of [...(state.scopeAll ?? [])].sort(byCodeUnit))
    out.append(TOWER_SCOPE_PARAM, `${name}${SCOPE_SEPARATOR}all`);
  return out.toString();
}

/** A Next.js `searchParams` record as `URLSearchParams`. */
export function searchParamsFrom(
  record: Readonly<Record<string, string | readonly string[] | undefined>>,
): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of Object.entries(record)) {
    if (typeof v === "string") out.append(k, v);
    else if (Array.isArray(v)) for (const x of v) out.append(k, x);
  }
  return out;
}

/**
 * The tree endpoint's URL for a repository (spec §6.2, read contract
 * Requests). `scope` is `recent` or `all` and `show_hidden` is `true` or
 * `false`: never another value the endpoint would refuse with 400.
 */
export function towerTreeUrl(
  fullName: string,
  showHidden: boolean,
  scope: TowerScope = "recent",
): string {
  const [owner = "", name = ""] = fullName.split("/");
  return (
    `/api/tower/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` +
    `?scope=${scope === "all" ? "all" : "recent"}&show_hidden=${showHidden ? "true" : "false"}`
  );
}
