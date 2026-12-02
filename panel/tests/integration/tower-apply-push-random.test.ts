import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Client } from "pg";
import { localDbConfig, probeLocalDb } from "./db";
import {
  apply,
  at,
  cell,
  cleanupRepos,
  comparableState,
  createRepo,
  event,
  issueRow,
  snapshot,
  stored,
  t,
  towerDigest,
} from "./tower-apply-helpers";
import { mulberry32, testSeed } from "../helpers/prng";
import type { TowerPush } from "@/lib/tower/contract";

// Layer 2.5 — S-222 (#490): seeded properties of `public.tower_apply_push`.
// RT-03 (monotonicity with ties and re-deliveries, seed 222003) was added on
// the planner's qa-engineer audit; RT-09 also covers non-owner blocks (D-72)
// and linked pull requests (verifier DR-1).
//
// Test plan: workstream/test-plan-control-tower-wave-a.md §7 (seed policy and
// tactics): RT-01 (order independence of cells and scalars), RT-02
// (idempotence under replay), RT-05 (concurrency), RT-09 (arrival-order
// independence of rework and waiting, against a TypeScript oracle of spec
// §8.3) and RT-10 (no removal, no hiding, no thaw, placement, against a
// reference model). Decisions D-21, D-33, D-34, D-37, D-42, D-58, D-59, D-60,
// D-62, D-63, D-68, D-72.
//
// Seeds: each tactic has a fixed default; `TEST_SEED` overrides it. Push ids,
// observed times and sent times all come from `mulberry32(seed)` and the fixed
// base instant of the helpers, never from `Math.random` or the wall clock. A
// failure message carries the tactic id, the seed and the iteration, so it
// replays with
//   TEST_SEED=<seed> pnpm --filter panel exec vitest run --project integration \
//     tests/integration/tower-apply-push-random.test.ts -t "<RT-id>"

const probe = await probeLocalDb();
let db: Client;
let repoCount = 0;
const repo = () => createRepo(db, `rnd${++repoCount}`);

type Rand = () => number;
type Json = Record<string, unknown>;

const int = (rand: Rand, n: number) => Math.floor(rand() * n);
const pick = <T>(rand: Rand, xs: readonly T[]): T => xs[int(rand, xs.length)]!;
function shuffle<T>(rand: Rand, xs: readonly T[]): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i--) {
    const j = int(rand, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
/** A version-4 UUID drawn from the generator. */
function uuid(rand: Rand): string {
  const hex = Array.from({ length: 32 }, () => int(rand, 16).toString(16));
  hex[12] = "4";
  hex[16] = "89ab"[int(rand, 4)]!;
  const s = hex.join("");
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20)}`;
}
/** Whether a push names issue `n`: an event for it, or a snapshot listing it. */
function namesIssue(p: TowerPush, n: number): boolean {
  if (p.kind === "event") return (p.event as { issue_number?: number }).issue_number === n;
  return ((p.issues ?? []) as { number: number }[]).some((i) => i.number === n);
}
/** `n` pairwise distinct times (seconds after the base), in random order. */
function distinctTimes(rand: Rand, n: number, from = 1000): number[] {
  const out: number[] = [];
  let x = from;
  for (let i = 0; i < n; i++) {
    x += 1 + int(rand, 90);
    out.push(x);
  }
  return shuffle(rand, out);
}

const GATES = ["quality_gates", "coverage_gate"] as const;
const STEPS = [
  "plan",
  "test_design",
  "build",
  "quality_gates",
  "coverage_gate",
  "fidelity_audit",
  "merged",
  "shipped",
] as const;
const STAGES = ["refine", "spec", "stories", "publish", "plan", "build", "audit", "ship"] as const;
const RESULTS = ["passed", "failed", "in_progress", "pending"] as const;
/** Gate results for RT-09, failures weighted so repeated failures occur at every seed. */
const GATE_RESULTS = ["failed", "failed", "passed", "in_progress"] as const;

describe.skipIf(!probe.available)("panel Layer 2.5 — S-222 tower_apply_push properties", () => {
  beforeAll(async () => {
    console.log(`[integration] ${probe.reason}`);
    db = new Client(localDbConfig());
    await db.connect();
    await cleanupRepos(db);
  });
  afterAll(async () => {
    await cleanupRepos(db);
    await db.end();
  });

  // ---- RT-09: rework and waiting do not depend on arrival order ----------

  describe("RT-09 arrival-order independence of summaries (D-34, D-62, D-72)", () => {
    const SEED = testSeed(222009);
    const ISSUES = [1, 2, 3, 4];

    /** One observation of the log as spec §8.3 defines it. */
    interface PrReport {
      issue: number;
      t: number;
      pr: { number: number; url: string; state: string; base: string };
    }

    interface Obs {
      issue: number;
      kind: "step" | "block" | "review";
      key: string;
      value: string;
      t: number;
      drift: number | null;
    }

    /**
     * 48 generated observations (12 per issue) packed into 25 pushes: one
     * baseline snapshot naming the issues, 8 snapshots (2 of audits, some
     * repeated with another drift; 6 carrying gate or plan cells and block
     * state, from default and non-default branches) and 16 events (gate
     * results, `changes_requested` with repeated review ids, raises and
     * clears, clears before any raise included). Per issue every observed and
     * content time is distinct, except a repeated audit, which is the same
     * audit by definition. Raises are on the owner or not (key `other`,
     * D-72), and linked pull requests come from snapshot lists (at the row's
     * content time) and `pull_request_linked` events (verifier DR-1).
     */
    function generate(rand: Rand): { pushes: TowerPush[]; log: Obs[]; prs: PrReport[] } {
      const pushes: TowerPush[] = [];
      const log: Obs[] = [];
      const prs: PrReport[] = [];
      const prOf = (n: number, number: number, time: number) => {
        const p = {
          number,
          url: `https://x/${number}`,
          state: pick(rand, ["open", "merged", "closed"]),
          base: "main",
        };
        prs.push({ issue: n, t: time, pr: p });
        return p;
      };
      const times = new Map(ISSUES.map((n) => [n, distinctTimes(rand, 12)]));
      const nextTime = (n: number) => times.get(n)!.pop()!;

      pushes.push(
        snapshot({
          pushId: uuid(rand),
          sentAt: 1,
          branch: "f0",
          issues: ISSUES.map((n) => ({ number: n })),
        }),
      );

      // Two audit snapshots (non-default, no block state).
      const firstAudit = new Map<number, number>();
      for (let s = 0; s < 2; s++) {
        const entries = ISSUES.map((n) => {
          const repeat = s === 1 && rand() < 0.5;
          const a = repeat ? firstAudit.get(n)! : nextTime(n);
          if (s === 0) firstAudit.set(n, a);
          const drift = int(rand, 3);
          log.push({ issue: n, kind: "step", key: "fidelity_audit", value: "passed", t: a, drift });
          return { number: n, drift_findings: drift, steps: { fidelity_audit: cell("passed", a) } };
        });
        pushes.push(
          snapshot({ pushId: uuid(rand), sentAt: 2, branch: `audit${s}`, issues: entries }),
        );
      }

      // Six snapshots with one cell per issue and block state.
      for (let s = 0; s < 6; s++) {
        const isDefault = rand() < 0.5;
        const entries = ISSUES.map((n) => {
          const c = nextTime(n);
          const key = rand() < 0.6 ? pick(rand, GATES) : "plan";
          const result = key === "plan" ? "passed" : pick(rand, GATE_RESULTS);
          log.push({ issue: n, kind: "step", key, value: result, t: c, drift: null });
          const blocked = rand() < 0.5;
          if (blocked)
            log.push({ issue: n, kind: "block", key: "owner", value: "raised", t: c, drift: null });
          else if (isDefault)
            log.push({
              issue: n,
              kind: "block",
              key: "owner",
              value: "cleared",
              t: c,
              drift: null,
            });
          const withPrs = rand() < 0.5;
          return {
            number: n,
            steps: { [key]: cell(result, c) },
            ...(blocked ? { blocked_on_owner: { since: at(1), note: null } } : {}),
            ...(withPrs
              ? {
                  pull_requests: shuffle(rand, [1, 2, 3])
                    .slice(0, 1 + int(rand, 2))
                    .map((k) => prOf(n, k, c)),
                }
              : {}),
          };
        });
        pushes.push(
          snapshot({
            pushId: uuid(rand),
            sentAt: 3,
            isDefault,
            branch: isDefault ? "main" : `f${s}`,
            issues: entries,
          }),
        );
      }

      // Sixteen events, four per issue.
      for (const n of ISSUES) {
        for (let e = 0; e < 4; e++) {
          const time = nextTime(n);
          // Every issue gets one non-owner raise and one clear (at random times),
          // so the D-72 walk is exercised at every seed; the rest are random.
          const kind =
            e === 0
              ? ("raise_other" as const)
              : e === 1
                ? ("clear" as const)
                : pick(rand, ["gate", "review", "raise", "clear", "link"] as const);
          const id = uuid(rand);
          if (kind === "gate") {
            const step = pick(rand, GATES);
            const result = pick(rand, GATE_RESULTS);
            log.push({ issue: n, kind: "step", key: step, value: result, t: time, drift: null });
            pushes.push(
              event(
                "step_result",
                time,
                { issue_number: n, step, result, evidence: undefined },
                { pushId: id },
              ),
            );
          } else if (kind === "review") {
            const review = `r${int(rand, 3)}`;
            log.push({
              issue: n,
              kind: "review",
              key: review,
              value: "changes_requested",
              t: time,
              drift: null,
            });
            pushes.push(
              event(
                "changes_requested",
                time,
                { issue_number: n, review_id: review },
                { pushId: id },
              ),
            );
          } else if (kind === "raise" || kind === "raise_other") {
            const onOwner = kind === "raise" && rand() < 0.6;
            log.push({
              issue: n,
              kind: "block",
              key: onOwner ? "owner" : "other",
              value: "raised",
              t: time,
              drift: null,
            });
            pushes.push(
              event("block_raised", time, { issue_number: n, on_owner: onOwner }, { pushId: id }),
            );
          } else if (kind === "link") {
            const pr = prOf(n, 1 + int(rand, 3), time);
            pushes.push(
              event(
                "pull_request_linked",
                time,
                { issue_number: n, pull_request: pr },
                { pushId: id },
              ),
            );
          } else {
            log.push({
              issue: n,
              kind: "block",
              key: "owner",
              value: "cleared",
              t: time,
              drift: null,
            });
            log.push({
              issue: n,
              kind: "block",
              key: "other",
              value: "cleared",
              t: time,
              drift: null,
            });
            pushes.push(event("block_cleared", time, { issue_number: n }, { pushId: id }));
          }
        }
      }
      return { pushes, log, prs };
    }

    /** The §8.3 walk, independently of the SQL, over the de-duplicated log. */
    function oracle(log: Obs[], prs: PrReport[], n: number) {
      const seen = new Map<string, Obs>();
      for (const o of log.filter((x) => x.issue === n)) {
        seen.set(`${o.kind}|${o.key}|${o.value}|${o.t}|${o.drift}`, o);
      }
      const obs = [...seen.values()];
      let rework = 0;
      for (const gate of GATES) {
        const xs = obs
          .filter((o) => o.kind === "step" && o.key === gate)
          .sort((a, b) => a.t - b.t || a.value.localeCompare(b.value));
        xs.forEach((o, i) => {
          if (o.value === "failed" && (i === 0 || xs[i - 1]!.value !== "failed")) rework++;
        });
      }
      const audits = new Map<number, boolean>();
      for (const o of obs.filter((x) => x.kind === "step" && x.key === "fidelity_audit")) {
        audits.set(o.t, (audits.get(o.t) ?? false) || (o.drift ?? 0) > 0);
      }
      rework += [...audits.values()].filter(Boolean).length;
      rework += new Set(obs.filter((o) => o.kind === "review").map((o) => o.key)).size;

      const blocks = obs
        .filter((o) => o.kind === "block" && o.key === "owner")
        .sort(
          (a, b) => a.t - b.t || (a.value === "cleared" ? 1 : 0) - (b.value === "cleared" ? 1 : 0),
        );
      let open: number | null = null;
      let waiting = 0;
      for (const b of blocks) {
        if (b.value === "raised" && open === null) open = b.t;
        else if (b.value === "cleared" && open !== null) {
          waiting += b.t - open;
          open = null;
        }
      }
      const others = obs
        .filter((o) => o.kind === "block" && o.key === "other")
        .sort(
          (a, b) => a.t - b.t || (a.value === "cleared" ? 1 : 0) - (b.value === "cleared" ? 1 : 0),
        );
      let otherOpen = false;
      for (const b of others) otherOpen = b.value === "raised" ? true : false;
      // Linked pull requests: per number, the newest report wins; sorted by number.
      const newest = new Map<number, PrReport>();
      for (const p of prs.filter((x) => x.issue === n)) {
        const cur = newest.get(p.pr.number);
        if (!cur || p.t > cur.t) newest.set(p.pr.number, p);
      }
      return {
        rework_count: rework,
        waiting_seconds: waiting,
        waiting_since: open,
        waiting_reported: blocks.some((b) => b.value === "raised"),
        blocked: otherOpen,
        pull_requests: [...newest.values()]
          .sort((a, b) => a.pr.number - b.pr.number)
          .map((p) => ({ ...p.pr, observed_at: stored(at(p.t)) })),
      };
    }

    it("RT-09: 10 permutations and one double delivery agree with the oracle", async () => {
      const rand = mulberry32(SEED);
      const { pushes, log, prs } = generate(rand);
      expect(pushes, `RT-09 seed ${SEED}`).toHaveLength(25);
      const deliveries: TowerPush[][] = [];
      for (let i = 0; i < 10; i++) deliveries.push(shuffle(rand, pushes));
      deliveries.push(shuffle(rand, [...pushes, ...pushes]));

      for (const [iteration, order] of deliveries.entries()) {
        const r = await repo();
        for (const p of order) await apply(db, r, p);
        for (const n of ISSUES) {
          const row = (await issueRow(db, r, n))!;
          const got = {
            rework_count: row.rework_count,
            waiting_seconds: row.waiting_seconds,
            waiting_since:
              row.blocked_on_owner_since === null
                ? null
                : (t(row.blocked_on_owner_since)! - t(at(0))!) / 1000,
            waiting_reported: row.waiting_reported,
            blocked: row.blocked,
            pull_requests: row.pull_requests,
          };
          const label = `RT-09 seed ${SEED} delivery ${iteration} issue ${n}`;
          expect(got, label).toEqual(oracle(log, prs, n));
          expect(row.waiting_seconds, label).toBeGreaterThanOrEqual(0);
        }
      }
    });
  });

  // ---- RT-10: no removal, no hiding, no thaw; placement --------------------

  describe("RT-10 no removal, no hiding, no thaw (D-58, D-59, D-60)", () => {
    const SEED = testSeed(222010);

    it("RT-10: 40 pushes after a baseline match the reference model", async () => {
      const rand = mulberry32(SEED);
      const r = await repo();
      const times = distinctTimes(rand, 400);
      const nextTime = () => times.pop()!;
      const HIDDEN_AT = at(27 * 86_400);

      // Model.
      const waves = new Set<string>(); // "prd/key"
      const prds = new Set<string>();
      const issues = new Set<number>();
      const hidden = new Map<string, string>(); // "issue:n" | "wave:p/k" | "prd:p"
      const frozen = new Map<number, string>(); // number -> row digest
      const events = new Map<
        string,
        { issue: number | null; wave: string | null; placed: boolean }
      >();
      const issueWave = new Map<number, string>();

      const WAVES = ["p1/A", "p1/B", "p2/A", "p2/B"];
      const prdEntry = (slug: string, keys: string[], sec: number) => ({
        slug,
        title: `PRD ${slug}`,
        waves: keys.map((k) => ({
          key: k,
          name: k,
          stages: { build: cell(pick(rand, RESULTS), sec) },
        })),
      });
      const issueEntry = (n: number, sec: number) => {
        const [p, k] = issueWave.get(n)!.split("/");
        return {
          number: n,
          title: `#${n} at ${sec}`,
          prd_slug: p,
          wave_key: k,
          steps: { [pick(rand, STEPS)]: cell(pick(rand, RESULTS), sec) },
        };
      };
      for (let n = 1; n <= 16; n++)
        issueWave.set(n, pick(rand, n <= 12 ? WAVES : [...WAVES, "p3/X"]));

      // Baseline: 2 PRDs, 4 waves, 12 issues; issues 1-6 shipped.
      const base = nextTime();
      await apply(
        db,
        r,
        snapshot({
          pushId: uuid(rand),
          sentAt: 1,
          isDefault: true,
          branch: "main",
          prds: [prdEntry("p1", ["A", "B"], base), prdEntry("p2", ["A", "B"], base)],
          issues: Array.from({ length: 12 }, (_, i) => {
            const e = issueEntry(i + 1, base);
            if (i < 6) e.steps = { shipped: cell("passed", base) };
            return e;
          }),
        }),
      );
      ["p1", "p2"].forEach((p) => prds.add(p));
      WAVES.forEach((w) => waves.add(w));
      for (let n = 1; n <= 12; n++) issues.add(n);
      let seq = 1;

      async function check(step: number, label: string) {
        const where = `RT-10 seed ${SEED} step ${step} (${label})`;
        const got = await db.query<{ k: string; hidden_at: string | null }>(
          `select 'prd:' || slug as k, to_jsonb(hidden_at) #>> '{}' as hidden_at from tower_prds where repository_id = $1
           union all
           select 'wave:' || p.slug || '/' || w.key, to_jsonb(w.hidden_at) #>> '{}' from tower_waves w join tower_prds p on p.id = w.prd_id where p.repository_id = $1
           union all
           select 'issue:' || number, to_jsonb(hidden_at) #>> '{}' from tower_issues where repository_id = $1`,
          [r],
        );
        const expectedKeys = [
          ...[...prds].map((p) => `prd:${p}`),
          ...[...waves].map((w) => `wave:${w}`),
          ...[...issues].map((n) => `issue:${n}`),
        ].sort();
        expect(got.rows.map((x) => x.k).sort(), where).toEqual(expectedKeys);
        for (const row of got.rows) {
          const want = hidden.get(row.k) ?? null;
          expect(row.hidden_at === null ? null : t(row.hidden_at), `${where} ${row.k}`).toBe(
            want === null ? null : t(want),
          );
        }
        for (const [n, digest] of frozen) {
          const d = await db.query(
            `select to_jsonb(i) as d from tower_issues i where repository_id = $1 and number = $2`,
            [r, n],
          );
          expect(JSON.stringify(d.rows[0].d), `${where} frozen #${n}`).toBe(digest);
          const logRows = await db.query(
            `select (select count(*) from tower_observations where issue_id = i.id)::int as o,
                    (select count(*) from tower_events where repository_id = i.repository_id and issue_number = i.number)::int as e
               from tower_issues i where repository_id = $1 and number = $2`,
            [r, n],
          );
          expect(logRows.rows[0], `${where} frozen #${n} log`).toEqual({ o: 0, e: 0 });
        }
        const ev = await db.query<{ push_id: string; placed: boolean }>(
          `select push_id, placed from tower_events where repository_id = $1`,
          [r],
        );
        const gotEvents = Object.fromEntries(ev.rows.map((x) => [x.push_id, x.placed]));
        const wantEvents = Object.fromEntries([...events].map(([id, e]) => [id, e.placed]));
        expect(gotEvents, `${where} placed`).toEqual(wantEvents);
        const m = await db.query(`select seq from tower_change_markers where repository_id = $1`, [
          r,
        ]);
        expect(Number(m.rows[0].seq), `${where} seq`).toBe(seq);
      }

      await check(0, "baseline");

      for (let step = 1; step <= 40; step++) {
        // A seeded change by hand between pushes.
        const roll = rand();
        if (roll < 0.2) {
          const k = pick(rand, [
            ...[...prds].map((p) => `prd:${p}`),
            ...[...waves].map((w) => `wave:${w}`),
            ...[...issues].map((n) => `issue:${n}`),
          ]);
          const [kind, id] = k.split(":") as [string, string];
          if (kind === "prd") {
            await db.query(
              `update tower_prds set hidden_at = $3 where repository_id = $1 and slug = $2`,
              [r, id, HIDDEN_AT],
            );
          } else if (kind === "wave") {
            const [p, w] = id.split("/");
            await db.query(
              `update tower_waves set hidden_at = $4 where key = $3 and prd_id = (select id from tower_prds where repository_id = $1 and slug = $2)`,
              [r, p, w, HIDDEN_AT],
            );
          } else {
            await db.query(
              `update tower_issues set hidden_at = $3 where repository_id = $1 and number = $2`,
              [r, Number(id), HIDDEN_AT],
            );
            // Hiding by hand changes the row; a frozen issue's digest is re-taken.
            if (frozen.has(Number(id))) {
              const d = await db.query(
                `select to_jsonb(i) as d from tower_issues i where repository_id = $1 and number = $2`,
                [r, Number(id)],
              );
              frozen.set(Number(id), JSON.stringify(d.rows[0].d));
            }
          }
          hidden.set(k, HIDDEN_AT);
        } else if (roll < 0.35) {
          const shipped = (
            await db.query<{ number: number }>(
              `select number from tower_issues where repository_id = $1 and shipped_at is not null and summary_final_at is null order by number`,
              [r],
            )
          ).rows.map((x) => x.number);
          if (shipped.length > 0) {
            const n = pick(rand, shipped);
            await db.query(
              `delete from tower_observations where issue_id = (select id from tower_issues where repository_id = $1 and number = $2)`,
              [r, n],
            );
            await db.query(
              `delete from tower_events where repository_id = $1 and issue_number = $2`,
              [r, n],
            );
            await db.query(
              `update tower_issues set summary_final_at = $3 where repository_id = $1 and number = $2`,
              [r, n, HIDDEN_AT],
            );
            for (const [id, e] of events) if (e.issue === n) events.delete(id);
            const d = await db.query(
              `select to_jsonb(i) as d from tower_issues i where repository_id = $1 and number = $2`,
              [r, n],
            );
            frozen.set(n, JSON.stringify(d.rows[0].d));
          }
        }

        // The push.
        const id = uuid(rand);
        if (rand() < 0.5) {
          const isDefault = rand() < 0.5;
          const sec = nextTime();
          const listedPrds = ["p1", "p2", "p3"].filter((p) =>
            p === "p3" ? rand() < 0.2 : rand() < 0.6,
          );
          const listedIssues = Array.from({ length: 16 }, (_, i) => i + 1).filter((n) =>
            n <= 12 ? rand() < 0.5 : rand() < 0.15,
          );
          const prdList = listedPrds.map((p) =>
            prdEntry(p, p === "p3" ? ["X"] : ["A", "B"].filter(() => rand() < 0.7), sec),
          );
          const res = await apply(
            db,
            r,
            snapshot({
              pushId: id,
              sentAt: 2,
              isDefault,
              branch: isDefault ? "main" : `f${step}`,
              prds: prdList,
              issues: listedIssues.map((n) => issueEntry(n, sec)),
            }),
          );
          expect(res.outcome).toBe("accepted");
          for (const p of prdList) {
            prds.add(p.slug);
            for (const w of p.waves) waves.add(`${p.slug}/${w.key}`);
          }
          for (const n of listedIssues) {
            if (!frozen.has(n)) {
              const [p, w] = issueWave.get(n)!.split("/") as [string, string];
              prds.add(p);
              waves.add(`${p}/${w}`);
            }
            issues.add(n);
          }
          let placedNow = 0;
          for (const e of events.values()) {
            if (e.placed) continue;
            if (
              (e.issue !== null && issues.has(e.issue) && !frozen.has(e.issue)) ||
              (e.wave !== null && waves.has(e.wave))
            ) {
              e.placed = true;
              placedNow++;
            }
          }
          expect(res.placed_events, `RT-10 seed ${SEED} step ${step} placed_events`).toBe(
            placedNow,
          );
          seq++;
          await check(step, "snapshot");
        } else {
          const sec = nextTime();
          if (rand() < 0.25) {
            const wave = pick(rand, [...WAVES, "p3/X"]);
            const [p, k] = wave.split("/");
            const res = await apply(
              db,
              r,
              event(
                "stage_result",
                sec,
                {
                  prd_slug: p,
                  wave_key: k,
                  stage: pick(rand, STAGES),
                  result: pick(rand, RESULTS),
                },
                { pushId: id },
              ),
            );
            events.set(id, { issue: null, wave, placed: waves.has(wave) });
            expect(res.placed_events).toBe(waves.has(wave) ? 1 : 0);
          } else {
            const n = 1 + int(rand, 16);
            const kind = pick(rand, [
              "step_result",
              "block_raised",
              "changes_requested",
              "pull_request_linked",
            ] as const);
            const res = await apply(db, r, event(kind, sec, { issue_number: n }, { pushId: id }));
            if (frozen.has(n)) {
              expect(res, `RT-10 seed ${SEED} step ${step} frozen event`).toEqual({
                outcome: "accepted",
                placed_events: 0,
                ignored_events: 1,
              });
            } else {
              events.set(id, { issue: n, wave: null, placed: issues.has(n) });
              expect(res.placed_events).toBe(issues.has(n) ? 1 : 0);
            }
          }
          seq++;
          await check(step, "event");
        }
      }
      expect(
        frozen.size + hidden.size,
        `RT-10 seed ${SEED}: the walk froze or hid something`,
      ).toBeGreaterThan(0);
    });
  });

  // ---- RT-01, RT-02, RT-05: a universe of PRDs, waves and issues ----------

  /**
   * Pushes over 2 PRDs, 3 waves and 6 issues. Snapshots come from three
   * non-default branches and list a random subset of items, each with every
   * scalar (D-42: a scalar's newest value is only defined among the rows that
   * report it). With `allKinds`, every event kind is generated too. Without
   * `ties`, observed and sent times are pairwise distinct, so no tie decides
   * anything (§8.2 keeps the stored value on a tie, which is order-dependent by
   * design). With `ties` (RT-03), times are drawn from a small grid, so equal
   * observed and sent times are frequent and are NOT pairwise distinct.
   */
  function universe(rand: Rand, count: number, allKinds: boolean, ties = false): TowerPush[] {
    const times = ties
      ? Array.from({ length: count * 12 }, () => 1000 + 30 * int(rand, count))
      : distinctTimes(rand, count * 12);
    const next = () => times.pop()!;
    const WAVES: [string, string][] = [
      ["a", "W1"],
      ["a", "W2"],
      ["b", "W1"],
    ];
    const ISSUE_WAVE: [string, string][] = [0, 1, 2, 0, 1, 2].map((i) => WAVES[i]!);
    const out: TowerPush[] = [];
    for (let i = 0; i < count; i++) {
      const id = uuid(rand);
      const roll = rand();
      if (roll < 0.4) {
        const sentAt = next();
        const prds = (["a", "b"] as const)
          .filter(() => rand() < 0.7)
          .map((slug) => ({
            slug,
            title: `${slug}@${sentAt}`,
            roadmap_status: pick(rand, ["not_started", "in_progress", "done"] as const),
            waves: WAVES.filter(([p]) => p === slug)
              .filter(() => rand() < 0.7)
              .map(([, key]) => ({
                key,
                name: `${key}@${sentAt}`,
                scope: `s${int(rand, 9)}`,
                position: int(rand, 5),
                stages: Object.fromEntries(
                  shuffle(rand, STAGES)
                    .slice(0, 1 + int(rand, 2))
                    .map((s) => [s, cell(pick(rand, RESULTS), next())]),
                ),
              })),
          }));
        const issues = [1, 2, 3, 4, 5, 6]
          .filter(() => rand() < 0.6)
          .map((n) => {
            const move = rand() < 0.2 ? pick(rand, WAVES) : ISSUE_WAVE[n - 1]!;
            const done = int(rand, 4);
            return {
              number: n,
              title: `#${n}@${sentAt}`,
              prd_slug: move[0],
              wave_key: move[1],
              subtasks: { done, total: done + int(rand, 3) },
              coverage_gate: {
                value: pick(rand, ["PASS", "FAIL", "SKIPPED"] as const),
                reason: null,
              },
              drift_findings: int(rand, 3),
              pull_requests: [
                { number: 100 + int(rand, 5), url: "https://x/pr", state: "open", base: "main" },
              ],
              steps: Object.fromEntries(
                shuffle(rand, STEPS)
                  .slice(0, 1 + int(rand, 3))
                  .map((s) => [s, cell(pick(rand, RESULTS), next())]),
              ),
            };
          });
        out.push(snapshot({ pushId: id, sentAt, branch: `b${int(rand, 3)}`, prds, issues }));
      } else {
        const sec = next();
        const n = 1 + int(rand, 6);
        const branch = `b${int(rand, 3)}`;
        const kinds = allKinds
          ? ([
              "step_result",
              "stage_result",
              "block_raised",
              "block_cleared",
              "changes_requested",
              "session_ended",
              "session_ended_wave",
              "pull_request_linked",
            ] as const)
          : (["step_result", "stage_result"] as const);
        const kind = pick(rand, kinds);
        const [p, w] = pick(rand, WAVES);
        const fields: Json =
          kind === "step_result"
            ? { issue_number: n, step: pick(rand, STEPS), result: pick(rand, RESULTS) }
            : kind === "stage_result"
              ? { prd_slug: p, wave_key: w, stage: pick(rand, STAGES), result: pick(rand, RESULTS) }
              : kind === "session_ended_wave"
                ? {
                    prd_slug: p,
                    wave_key: w,
                    usage: {
                      model: `m${int(rand, 3)}`,
                      input_tokens: int(rand, 100),
                      output_tokens: int(rand, 10),
                    },
                  }
                : kind === "session_ended"
                  ? {
                      issue_number: n,
                      usage: {
                        model: `m${int(rand, 3)}`,
                        input_tokens: int(rand, 100),
                        output_tokens: int(rand, 10),
                      },
                    }
                  : kind === "changes_requested"
                    ? { issue_number: n, review_id: `r${int(rand, 4)}` }
                    : kind === "block_raised"
                      ? { issue_number: n, on_owner: rand() < 0.7 }
                      : kind === "pull_request_linked"
                        ? {
                            issue_number: n,
                            pull_request: {
                              number: 100 + int(rand, 5),
                              url: "https://x/pr",
                              state: pick(rand, ["open", "merged", "closed"]),
                              base: "main",
                            },
                          }
                        : { issue_number: n };
        out.push(event(kind, sec, fields, { pushId: id, branch }));
      }
    }
    return out;
  }

  it("RT-03: a walk with ties and re-deliveries never moves a count, a cell or the first observation backward", async () => {
    const SEED = testSeed(222003);
    const rand = mulberry32(SEED);
    const pushes = universe(rand, 60, true, true);
    const r = await repo();
    const delivered: TowerPush[] = [];
    let seq = 0;
    let frozen: { number: number; digest: string } | null = null;
    // Deliveries after the freeze that named the frozen issue (S-224 carry-
    // forward): proves the frozen-row check below is not vacuous.
    let frozenTargeted = 0;
    type Seen = {
      rework: number;
      events: number;
      first: number | null;
      cells: Record<string, number>;
      prs: number[];
      waitingReported: boolean;
    };
    const before = new Map<number, Seen>();

    const deliveries: TowerPush[] = [];
    for (const p of pushes) {
      deliveries.push(p);
      if (rand() < 0.15) deliveries.push(pick(rand, deliveries)); // a re-delivery
    }

    for (const [step, p] of deliveries.entries()) {
      const where = `RT-03 seed ${SEED} delivery ${step}`;
      const duplicate = delivered.some((d) => d.push_id === p.push_id);
      if (frozen !== null && namesIssue(p, frozen.number)) frozenTargeted++;
      const res = await apply(db, r, p);
      expect(res.outcome, where).toBe(duplicate ? "duplicate" : "accepted");
      delivered.push(p);
      if (!duplicate) seq++;
      const m = await db.query(`select seq from tower_change_markers where repository_id = $1`, [
        r,
      ]);
      expect(Number(m.rows[0].seq), `${where} seq`).toBe(seq);

      // Freeze one shipped-or-not issue by SQL once, as the prune job would (D-59).
      if (step === 20 && frozen === null) {
        const any = await db.query<{ number: number }>(
          `select number from tower_issues where repository_id = $1 order by number limit 1`,
          [r],
        );
        if (any.rows[0]) {
          const n = any.rows[0].number;
          await db.query(
            `delete from tower_observations where issue_id = (select id from tower_issues where repository_id = $1 and number = $2)`,
            [r, n],
          );
          await db.query(
            `delete from tower_events where repository_id = $1 and issue_number = $2`,
            [r, n],
          );
          await db.query(
            `update tower_issues set summary_final_at = $3 where repository_id = $1 and number = $2`,
            [r, n, at(27 * 86_400)],
          );
          const d = await db.query(
            `select to_jsonb(i) as d from tower_issues i where repository_id = $1 and number = $2`,
            [r, n],
          );
          frozen = { number: n, digest: JSON.stringify(d.rows[0].d) };
          before.delete(n);
        }
      }

      const rows = await db.query<{ number: number; j: Record<string, unknown> }>(
        `select number, to_jsonb(i) as j from tower_issues i where repository_id = $1`,
        [r],
      );
      for (const { number, j } of rows.rows) {
        if (frozen?.number === number) {
          expect(JSON.stringify(j), `${where} frozen #${number}`).toBe(frozen.digest);
          continue;
        }
        const cells = Object.fromEntries(
          Object.entries(j.steps as Record<string, { observed_at: string }>).map(([k, c]) => [
            k,
            Date.parse(c.observed_at),
          ]),
        );
        const now: Seen = {
          rework: j.rework_count as number,
          events: j.event_count as number,
          first: t(j.first_observed_at),
          cells,
          prs: (j.pull_requests as { number: number }[]).map((x) => x.number),
          waitingReported: j.waiting_reported as boolean,
        };
        const prev = before.get(number);
        if (prev) {
          expect(now.rework, `${where} #${number} rework_count`).toBeGreaterThanOrEqual(
            prev.rework,
          );
          expect(now.events, `${where} #${number} event_count`).toBeGreaterThanOrEqual(prev.events);
          if (prev.first !== null) {
            expect(now.first, `${where} #${number} first_observed_at`).not.toBeNull();
            expect(now.first!, `${where} #${number} first_observed_at`).toBeLessThanOrEqual(
              prev.first,
            );
          }
          for (const [k, time] of Object.entries(prev.cells)) {
            expect(now.cells[k], `${where} #${number}.${k} observed_at`).toBeGreaterThanOrEqual(
              time,
            );
          }
          // Linked pull requests are merged by number and never removed (D-58,
          // verifier DR-1): no number that was listed disappears.
          expect(now.prs, `${where} #${number} pull_requests`).toEqual(
            expect.arrayContaining(prev.prs),
          );
          // `waiting_seconds` itself is NOT monotonic: an earlier clear that
          // arrives late shortens an interval (raise 0s, clear 600s, then a
          // late clear at 300s gives 600 -> 300), by design (D-34; test plan
          // RT-03 row). What never reverts is that waiting was reported, since
          // the observation log only grows.
          if (prev.waitingReported) {
            expect(now.waitingReported, `${where} #${number} waiting_reported`).toBe(true);
          }
        }
        before.set(number, now);
      }
    }
    expect(deliveries.length, `RT-03 seed ${SEED}: re-deliveries happened`).toBeGreaterThan(
      pushes.length,
    );
    // The frozen-issue check is not vacuous: an issue was frozen, and at least
    // one later delivery named it, so the walk tried to change it (D-59).
    expect(frozen, `RT-03 seed ${SEED}: an issue was frozen`).not.toBeNull();
    expect(
      frozenTargeted,
      `RT-03 seed ${SEED}: a later delivery named the frozen issue`,
    ).toBeGreaterThan(0);
  });

  it("RT-01: 30 pushes in 12 shuffled orders leave the same cells and scalars, equal to the newest values", async () => {
    const SEED = testSeed(222001);
    const rand = mulberry32(SEED);
    const pushes = universe(rand, 30, false);
    const states: Json[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await repo();
      for (const p of shuffle(rand, pushes)) await apply(db, r, p);
      states.push(await comparableState(db, r));
    }
    for (const [i, s] of states.entries()) {
      // Events and their placement time differ by order only in `placed`
      // timing, never in the end state: compare the whole state.
      expect(s, `RT-01 seed ${SEED} order ${i}`).toEqual(states[0]);
    }

    // Oracle: each cell is the report with the greatest observed_at; each
    // issue scalar comes from the row with the greatest content time.
    const cells = new Map<
      string,
      { result: string; observed_at: string; branch: string; t: number }
    >();
    const scalars = new Map<number, { title: string; c: number }>();
    const offer = (k: string, c: Json, branch: string) => {
      const time = Date.parse(c.observed_at as string);
      const cur = cells.get(k);
      if (!cur || time > cur.t)
        cells.set(k, {
          result: c.result as string,
          observed_at: c.observed_at as string,
          branch,
          t: time,
        });
    };
    for (const p of pushes) {
      if (p.kind === "snapshot") {
        for (const prd of p.prds)
          for (const w of prd.waves ?? [])
            for (const [s, c] of Object.entries(w.stages ?? {}))
              offer(`w:${prd.slug}/${w.key}:${s}`, c as unknown as Json, p.branch);
        for (const i of p.issues) {
          const steps = Object.values(i.steps ?? {}).map((c) => Date.parse(c!.observed_at));
          const c = Math.max(Date.parse(p.sent_at), ...steps);
          const cur = scalars.get(i.number);
          if (!cur || c > cur.c) scalars.set(i.number, { title: i.title as string, c });
          for (const [s, cl] of Object.entries(i.steps ?? {}))
            offer(`i:${i.number}:${s}`, cl as unknown as Json, p.branch);
        }
      } else if (p.event.kind === "step_result") {
        offer(`i:${p.event.issue_number}:${p.event.step}`, p.event as unknown as Json, p.branch);
      } else if (p.event.kind === "stage_result") {
        offer(
          `w:${p.event.prd_slug}/${p.event.wave_key}:${p.event.stage}`,
          p.event as unknown as Json,
          p.branch,
        );
      }
    }
    const s0 = states[0]!;
    const known = new Set((s0.issues as Json[]).map((i) => i.number as number));
    for (const i of s0.issues as Json[]) {
      expect(i.title, `RT-01 seed ${SEED} #${i.number} title`).toBe(
        scalars.get(i.number as number)!.title,
      );
      for (const [s, c] of Object.entries(i.steps as Record<string, Json>)) {
        const want = cells.get(`i:${i.number}:${s}`)!;
        expect(
          { result: c.result, observed_at: c.observed_at, branch: c.branch },
          `RT-01 seed ${SEED} #${i.number}.${s}`,
        ).toEqual({
          result: want.result,
          observed_at: stored(want.observed_at),
          branch: want.branch,
        });
      }
    }
    for (const w of s0.waves as Json[]) {
      for (const [s, c] of Object.entries(w.stages as Record<string, Json>)) {
        const want = cells.get(`w:${w.prd}/${w.key}:${s}`)!;
        expect(
          { result: c.result, observed_at: c.observed_at },
          `RT-01 seed ${SEED} ${w.prd}/${w.key}.${s}`,
        ).toEqual({
          result: want.result,
          observed_at: stored(want.observed_at),
        });
      }
    }
    // Every cell the oracle holds for a known item is present.
    for (const k of cells.keys()) {
      if (k.startsWith("i:") && known.has(Number(k.split(":")[1]))) {
        const [, num, step] = k.split(":");
        const issue = (s0.issues as Json[]).find((i) => i.number === Number(num))!;
        expect((issue.steps as Json)[step!], `RT-01 seed ${SEED} ${k} present`).toBeDefined();
      }
    }
  });

  it("RT-02: re-delivered pushes are duplicates and change no tower data", async () => {
    const SEED = testSeed(222002);
    const rand = mulberry32(SEED);
    const pushes = universe(rand, 25, true);
    const r1 = await repo();
    for (const p of pushes) await apply(db, r1, p);

    const deliveries: TowerPush[] = [...pushes];
    let redeliveries = 0;
    for (const p of pushes) {
      const extra = 1 + int(rand, 3);
      for (let k = 0; k < extra; k++) {
        const from = deliveries.indexOf(p) + 1;
        deliveries.splice(from + int(rand, deliveries.length - from + 1), 0, p);
        redeliveries++;
      }
    }
    const r2 = await repo();
    const seen = new Set<string>();
    for (const [i, p] of deliveries.entries()) {
      const before = seen.has(p.push_id) ? await towerDigest(db, r2) : null;
      const res = await apply(db, r2, p);
      if (before !== null) {
        expect(res.outcome, `RT-02 seed ${SEED} delivery ${i}`).toBe("duplicate");
        expect(await towerDigest(db, r2), `RT-02 seed ${SEED} delivery ${i} digest`).toBe(before);
      } else {
        expect(res.outcome, `RT-02 seed ${SEED} delivery ${i}`).toBe("accepted");
      }
      seen.add(p.push_id);
    }
    expect(await comparableState(db, r2), `RT-02 seed ${SEED}`).toEqual(
      await comparableState(db, r1),
    );
    const m = await db.query(`select seq from tower_change_markers where repository_id = $1`, [r2]);
    expect(Number(m.rows[0].seq)).toBe(pushes.length);
    const dup = await db.query(
      `select count(*)::int as n from tower_pushes where repository_id = $1 and outcome = 'duplicate'`,
      [r2],
    );
    expect(dup.rows[0].n).toBe(redeliveries);
  });

  it("RT-05: 15 pairs applied concurrently equal the same pairs applied in sequence", async () => {
    const SEED = testSeed(222005);
    const rand = mulberry32(SEED);
    const pushes = universe(rand, 30, true);
    const [concurrent, sequential] = [await repo(), await repo()];
    const c1 = new Client(localDbConfig());
    const c2 = new Client(localDbConfig());
    await Promise.all([c1.connect(), c2.connect()]);
    try {
      for (let i = 0; i < 15; i++) {
        const [a, b] = [pushes[2 * i]!, pushes[2 * i + 1]!];
        const seqBefore = Number(
          (
            await db.query(`select seq from tower_change_markers where repository_id = $1`, [
              concurrent,
            ])
          ).rows[0].seq,
        );
        const out = await Promise.all([apply(c1, concurrent, a), apply(c2, concurrent, b)]);
        expect(
          out.map((x) => x.outcome),
          `RT-05 seed ${SEED} pair ${i}`,
        ).toEqual(["accepted", "accepted"]);
        const seqAfter = Number(
          (
            await db.query(`select seq from tower_change_markers where repository_id = $1`, [
              concurrent,
            ])
          ).rows[0].seq,
        );
        expect(seqAfter - seqBefore).toBe(2);
        await apply(db, sequential, a);
        await apply(db, sequential, b);
        expect(await comparableState(db, concurrent), `RT-05 seed ${SEED} pair ${i}`).toEqual(
          await comparableState(db, sequential),
        );
      }
    } finally {
      await Promise.all([c1.end(), c2.end()]);
    }
  });
});
