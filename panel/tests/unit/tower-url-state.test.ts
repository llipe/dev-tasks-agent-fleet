import { describe, expect, it } from "vitest";

import { mulberry32, testSeed } from "../helpers/prng";
import {
  parseTowerUrlState,
  searchParamsFrom,
  serializeTowerUrlState,
  towerRowId,
  towerTreeUrl,
  type TowerRowRef,
  type TowerUrlState,
} from "@/lib/tower/url-state";

// Layer 1 — S-230 (#498): the `/tower` URL state. Which rows are open and
// which repositories show hidden items live in the query, so a reload keeps
// the tree open (S-230-AC-7) and "show hidden" survives it (D-85).
//
// Test plan `workstream/test-plan-control-tower-wave-b.md` v1.1 §3.2 (URL-U):
// TC-230-21, TC-230-22, TC-230-41; §7 RT-15.

const state = (open: string[], showHidden: string[] = []): TowerUrlState => ({
  open: new Set(open),
  showHidden: new Set(showHidden),
});

const roundTrip = (s: TowerUrlState) =>
  parseTowerUrlState(new URLSearchParams(serializeTowerUrlState(s)));

const sorted = (xs: Iterable<string>) => [...xs].sort();

describe("row ids", () => {
  it("are distinct per kind and per key", () => {
    const refs: TowerRowRef[] = [
      { kind: "repository", repository: "acme/console" },
      { kind: "prd", repository: "acme/console", prd: "ops" },
      { kind: "wave", repository: "acme/console", prd: "ops", wave: "Wave A" },
      { kind: "no_prd", repository: "acme/console" },
      { kind: "no_wave", repository: "acme/console", prd: "ops" },
      { kind: "prd", repository: "acme/other", prd: "ops" },
      { kind: "wave", repository: "acme/console", prd: "ops~x", wave: "y" },
      { kind: "wave", repository: "acme/console", prd: "ops", wave: "x~y" },
    ];
    const ids = refs.map(towerRowId);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("TC-230-21: serialize and parse round-trip", () => {
  it("keeps keys holding /, spaces, &, #, %, ~ and non-ASCII", () => {
    const keys = ["a/b", "Wave A", "x&y=1", "#912", "100%", "tilde~key", "Ola — 波", "+plus"];
    const open = [
      towerRowId({ kind: "repository", repository: "acme/console" }),
      towerRowId({ kind: "no_prd", repository: "acme/console" }),
      ...keys.map((k) => towerRowId({ kind: "prd", repository: "acme/console", prd: k })),
      ...keys.map((k) =>
        towerRowId({ kind: "wave", repository: "acme/console", prd: k, wave: `${k}!` }),
      ),
      ...keys.map((k) => towerRowId({ kind: "no_wave", repository: "acme/console", prd: k })),
    ];
    const s = state(open, ["acme/console"]);
    const back = roundTrip(s);
    expect(sorted(back.open)).toEqual(sorted(open));
    expect(sorted(back.showHidden)).toEqual(["acme/console"]);
  });

  it("is stable: equal states give equal query strings, whatever the insertion order", () => {
    const a = state(
      [
        towerRowId({ kind: "repository", repository: "b/b" }),
        towerRowId({ kind: "repository", repository: "a/a" }),
      ],
      ["b/b", "a/a"],
    );
    const b = state(
      [
        towerRowId({ kind: "repository", repository: "a/a" }),
        towerRowId({ kind: "repository", repository: "b/b" }),
      ],
      ["a/a", "b/b"],
    );
    expect(serializeTowerUrlState(a)).toBe(serializeTowerUrlState(b));
  });

  it("the empty state is the empty query", () => {
    expect(serializeTowerUrlState(state([]))).toBe("");
  });

  it("keeps parameters it does not own (a later scope control's, for one)", () => {
    const base = new URLSearchParams("scope=all&open=junk&show_hidden=x%2Fy");
    const q = serializeTowerUrlState(
      state([towerRowId({ kind: "repository", repository: "a/a" })]),
      base,
    );
    const p = new URLSearchParams(q);
    expect(p.get("scope")).toBe("all");
    expect(p.getAll("show_hidden")).toEqual([]);
    expect(sorted(parseTowerUrlState(p).open)).toEqual([
      towerRowId({ kind: "repository", repository: "a/a" }),
    ]);
  });
});

describe("TC-230-22: parsing hostile queries", () => {
  it("ignores unknown parameters and collapses duplicates", () => {
    const id = towerRowId({ kind: "repository", repository: "acme/console" });
    const p = new URLSearchParams();
    p.append("open", id);
    p.append("open", id);
    p.append("utm_source", "x");
    p.append("show_hidden", "acme/console");
    p.append("show_hidden", "acme/console");
    const s = parseTowerUrlState(p);
    expect([...s.open]).toEqual([id]);
    expect([...s.showHidden]).toEqual(["acme/console"]);
  });

  it("drops empty, malformed, overlong and markup values without throwing", () => {
    const p = new URLSearchParams();
    for (const v of [
      "",
      "~",
      "r",
      "r~",
      "z~acme%2Fconsole",
      "r~%E0%A4%A",
      "p~acme%2Fconsole",
      "w~acme%2Fconsole~ops",
      "r~NOT A NAME",
      `r~${"a".repeat(10_000)}/b`,
      `p~acme%2Fconsole~${"s".repeat(101)}`,
      "<script>alert(1)</script>",
      "r~acme%2Fconsole~extra",
    ]) {
      p.append("open", v);
    }
    p.append("show_hidden", "<img src=x onerror=alert(1)>");
    p.append("show_hidden", "x".repeat(10_000));
    const s = parseTowerUrlState(p);
    expect([...s.open]).toEqual([]);
    expect([...s.showHidden]).toEqual([]);
  });

  it("returns plain strings only", () => {
    const p = new URLSearchParams(
      serializeTowerUrlState(
        state([towerRowId({ kind: "prd", repository: "a/b", prd: "<b>x</b>" })]),
      ),
    );
    for (const v of parseTowerUrlState(p).open) expect(typeof v).toBe("string");
  });

  it("caps the number of open rows", () => {
    const p = new URLSearchParams();
    for (let i = 0; i < 2_000; i++) {
      p.append("open", towerRowId({ kind: "prd", repository: "a/b", prd: `p${i}` }));
    }
    expect(parseTowerUrlState(p).open.size).toBeLessThanOrEqual(500);
  });

  it("reads a Next.js searchParams record the same way", () => {
    const id = towerRowId({ kind: "repository", repository: "acme/console" });
    const s = parseTowerUrlState(
      searchParamsFrom({ open: [id, id], show_hidden: "acme/console", other: undefined }),
    );
    expect([...s.open]).toEqual([id]);
    expect([...s.showHidden]).toEqual(["acme/console"]);
  });
});

describe("TC-230-41: show hidden per repository", () => {
  it("round-trips 'show hidden' on for one of two repositories", () => {
    const back = roundTrip(state([], ["acme/console"]));
    expect(back.showHidden.has("acme/console")).toBe(true);
    expect(back.showHidden.has("acme/idle")).toBe(false);
  });

  it.each([["false"], ["TRUE"], ["true"], [""], ["Acme/Console"]])(
    "a show_hidden value of %j is off for every repository",
    (v) => {
      const s = parseTowerUrlState(new URLSearchParams([["show_hidden", v]]));
      expect([...s.showHidden]).toEqual([]);
    },
  );

  it("the tree request only ever carries show_hidden=true or false", () => {
    expect(towerTreeUrl("acme/console", true)).toBe(
      "/api/tower/repositories/acme/console?scope=recent&show_hidden=true",
    );
    expect(towerTreeUrl("acme/console", false)).toBe(
      "/api/tower/repositories/acme/console?scope=recent&show_hidden=false",
    );
  });

  it("encodes each path segment of the tree request", () => {
    expect(towerTreeUrl("a.b/c_d-e", false)).toBe(
      "/api/tower/repositories/a.b/c_d-e?scope=recent&show_hidden=false",
    );
  });
});

describe("RT-15: random URL states round-trip (seed 230015)", () => {
  it("identity over 2,000 random states", () => {
    const seed = testSeed(230015);
    const rand = mulberry32(seed);
    const int = (n: number) => Math.floor(rand() * n);
    const alphabet = [..."abc /&#%~+=?;:,'\"<>éü波🙂-_.", "\u202E", "\u200B"];
    const key = () => {
      const len = 1 + int(20);
      let s = "";
      while (s.length < len) s += alphabet[int(alphabet.length)];
      return s.slice(0, 100);
    };
    const repo = () => `r${int(5)}/n${int(5)}`;
    for (let iter = 0; iter < 2_000; iter++) {
      const open: string[] = [];
      for (let i = 0; i < int(8); i++) {
        const k = int(5);
        const repository = repo();
        open.push(
          towerRowId(
            k === 0
              ? { kind: "repository", repository }
              : k === 1
                ? { kind: "prd", repository, prd: key() }
                : k === 2
                  ? { kind: "wave", repository, prd: key(), wave: key() }
                  : k === 3
                    ? { kind: "no_prd", repository }
                    : { kind: "no_wave", repository, prd: key() },
          ),
        );
      }
      const hidden = Array.from({ length: int(3) }, repo);
      const back = roundTrip(state(open, hidden));
      const msg = `RT-15 seed=${seed} iteration=${iter}`;
      expect(sorted(back.open), msg).toEqual(sorted(new Set(open)));
      expect(sorted(back.showHidden), msg).toEqual(sorted(new Set(hidden)));
    }
  });
});
