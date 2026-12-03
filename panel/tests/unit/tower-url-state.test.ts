import { describe, expect, it } from "vitest";

import { mulberry32, testSeed } from "../helpers/prng";
import {
  parseTowerUrlState,
  searchParamsFrom,
  serializeTowerUrlState,
  towerRowId,
  towerScopeOf,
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
//
// S-233 (#501) adds each repository's scope, Recent (the default) or
// Everything, kept as `scope=<owner/name>~all` (S-233-AC-3): test plan §3.5
// TC-233-08, TC-233-09, §6 EC-60, and the scope half of RT-15.

const state = (
  open: string[],
  showHidden: string[] = [],
  scopeAll: string[] = [],
): TowerUrlState => ({
  open: new Set(open),
  showHidden: new Set(showHidden),
  scopeAll: new Set(scopeAll),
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

  it("keeps parameters it does not own", () => {
    const base = new URLSearchParams("utm=x&open=junk&show_hidden=x%2Fy&scope=x%2Fy~all");
    const q = serializeTowerUrlState(
      state([towerRowId({ kind: "repository", repository: "a/a" })]),
      base,
    );
    const p = new URLSearchParams(q);
    expect(p.get("utm")).toBe("x");
    expect(p.getAll("show_hidden")).toEqual([]);
    // S-233: the scope is this module's own parameter now, so it is rewritten.
    expect(p.getAll("scope")).toEqual([]);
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
      const everything = Array.from({ length: int(3) }, repo);
      const back = roundTrip(state(open, hidden, everything));
      const msg = `RT-15 seed=${seed} iteration=${iter}`;
      expect(sorted(back.open), msg).toEqual(sorted(new Set(open)));
      expect(sorted(back.showHidden), msg).toEqual(sorted(new Set(hidden)));
      // S-233: each repository's scope round-trips too.
      expect(sorted(back.scopeAll ?? []), msg).toEqual(sorted(new Set(everything)));
    }
  });
});

describe("TC-233-08: the scope, per repository (S-233-AC-3)", () => {
  it("absent is Recent for every repository", () => {
    const s = parseTowerUrlState(new URLSearchParams());
    expect(towerScopeOf(s, "acme/console")).toBe("recent");
    expect([...(s.scopeAll ?? [])]).toEqual([]);
  });

  it("`<owner/name>~all` is Everything for that repository only", () => {
    const s = parseTowerUrlState(new URLSearchParams([["scope", "acme/console~all"]]));
    expect(towerScopeOf(s, "acme/console")).toBe("all");
    expect(towerScopeOf(s, "acme/idle")).toBe("recent");
  });

  it("two repositories keep their own values", () => {
    const s = parseTowerUrlState(
      new URLSearchParams([
        ["scope", "acme/console~all"],
        ["scope", "acme/idle~recent"],
        ["scope", "b.c/d_e-f~all"],
      ]),
    );
    expect(towerScopeOf(s, "acme/console")).toBe("all");
    expect(towerScopeOf(s, "acme/idle")).toBe("recent");
    expect(towerScopeOf(s, "b.c/d_e-f")).toBe("all");
  });

  it("serializes only Everything, sorted, beside the other state, and reads it back", () => {
    const id = towerRowId({ kind: "repository", repository: "acme/console" });
    const q = serializeTowerUrlState(state([id], ["acme/console"], ["b/b", "acme/console"]));
    const p = new URLSearchParams(q);
    expect(p.getAll("scope")).toEqual(["acme/console~all", "b/b~all"]);
    expect(p.getAll("open")).toEqual([id]);
    expect(p.getAll("show_hidden")).toEqual(["acme/console"]);
    const back = parseTowerUrlState(p);
    expect(sorted(back.scopeAll ?? [])).toEqual(["acme/console", "b/b"]);
  });

  it("a state without a scope set serializes as all Recent", () => {
    const q = serializeTowerUrlState({ open: new Set(), showHidden: new Set() });
    expect(q).toBe("");
  });

  it("reads a Next.js searchParams record the same way", () => {
    const s = parseTowerUrlState(searchParamsFrom({ scope: ["acme/console~all", "x/y~all"] }));
    expect(sorted(s.scopeAll ?? [])).toEqual(["acme/console", "x/y"]);
  });
});

describe("TC-233-09 / EC-60: a scope value the page does not know is Recent", () => {
  it.each([
    ["acme/console~ALL"],
    ["acme/console~everything"],
    ["acme/console~"],
    ["acme/console"],
    ["all"],
    ["ALL"],
    ["everything"],
    [""],
    ["~all"],
    ["<b>~all"],
    ["acme/console~<b>"],
    ["Acme/Console~all"],
    ["acme/console~all~all"],
  ])("%j", (v) => {
    const s = parseTowerUrlState(new URLSearchParams([["scope", v]]));
    expect([...(s.scopeAll ?? [])]).toEqual([]);
    expect(towerScopeOf(s, "acme/console")).toBe("recent");
  });

  it("an overlong repository name", () => {
    const s = parseTowerUrlState(new URLSearchParams([["scope", `${"a".repeat(10_000)}/b~all`]]));
    expect([...(s.scopeAll ?? [])]).toEqual([]);
  });

  it("a repository named twice is ambiguous, so Recent, even when both say all", () => {
    for (const second of ["acme/console~all", "acme/console~recent"]) {
      const s = parseTowerUrlState(
        new URLSearchParams([
          ["scope", "acme/console~all"],
          ["scope", second],
          ["scope", "acme/idle~all"],
        ]),
      );
      expect(towerScopeOf(s, "acme/console")).toBe("recent");
      expect(towerScopeOf(s, "acme/idle")).toBe("all");
    }
  });

  it("the tree request only ever carries scope=recent or scope=all", () => {
    expect(towerTreeUrl("acme/console", false, "all")).toBe(
      "/api/tower/repositories/acme/console?scope=all&show_hidden=false",
    );
    expect(towerTreeUrl("acme/console", true, "recent")).toBe(
      "/api/tower/repositories/acme/console?scope=recent&show_hidden=true",
    );
    // Whatever the URL held, the request is built from a parsed scope.
    for (const v of ["ALL", "everything", "", "<b>", "acme/console~ALL"]) {
      const s = parseTowerUrlState(new URLSearchParams([["scope", v]]));
      const url = new URL(
        towerTreeUrl("acme/console", false, towerScopeOf(s, "acme/console")),
        "http://x",
      );
      expect(["recent", "all"]).toContain(url.searchParams.get("scope"));
    }
  });
});

describe("the scope list is capped like the open rows", () => {
  it("reads at most 500 repositories from `scope`", () => {
    const p = new URLSearchParams();
    for (let i = 0; i < 2_000; i++) p.append("scope", `r${i}/n~all`);
    const s = parseTowerUrlState(p);
    expect(s.scopeAll?.size).toBe(500);
  });
});
