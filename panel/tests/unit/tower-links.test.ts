import { describe, expect, it } from "vitest";

import { mulberry32, testSeed } from "../helpers/prng";
import { towerPullRequestHref } from "@/lib/tower/links";

// Layer 1 — S-230 (#498): the pull-request link rule (S-230-AC-8, spec §12).
// A pushed URL becomes a link only when it starts with `https://github.com/`
// and parses to origin `https://github.com`; otherwise the page shows the
// number as text.
//
// Test plan v1.1 §3.2 (LNK-U): TC-230-24, TC-230-25; §7 RT-17.

describe("TC-230-24: a GitHub pull-request URL is a link", () => {
  it.each([
    "https://github.com/llipe/riel/pull/915",
    "https://github.com/acme/console/pull/1",
    "https://github.com/a/b/pull/2?x=1#y",
  ])("%s", (url) => {
    expect(towerPullRequestHref(url)).toBe(url);
  });
});

describe("TC-230-25: anything else is not a link", () => {
  it.each([
    "http://github.com/llipe/riel/pull/915",
    "https://github.com.evil.example/llipe/riel/pull/915",
    "https://evil.example/https://github.com/",
    "https://github.com@evil.example/",
    "//github.com/llipe/riel/pull/915",
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    " https://github.com/llipe/riel/pull/915",
    "HTTPS://GITHUB.COM/llipe/riel/pull/915",
    "https://github.com",
    "https://github.com:8443/x",
    "https://user:pass@github.com/x",
    "https://github.com\\@evil.example/",
    "",
  ])("%j", (url) => {
    expect(towerPullRequestHref(url)).toBeNull();
  });

  it.each([[null], [undefined], [42], [{}], [["https://github.com/x"]]])("%j", (v) => {
    expect(towerPullRequestHref(v)).toBeNull();
  });
});

describe("RT-17: 5,000 mutated URLs (seed 230017)", () => {
  it("a link exactly when the string starts with https://github.com/ and parses to that origin", () => {
    const seed = testSeed(230017);
    const rand = mulberry32(seed);
    const int = (n: number) => Math.floor(rand() * n);
    const base = "https://github.com/o/r/pull/1";
    const mutations: ((s: string) => string)[] = [
      (s) => s.replace("https", ["http", "HTTPS", "javascript", "ftp", "https"][int(5)]!),
      (s) =>
        s.replace(
          "github.com",
          ["github.com.evil.example", "GITHUB.COM", "github.co", "evil.example"][int(4)]!,
        ),
      (s) => s.replace("github.com", `github.com:${int(70_000)}`),
      (s) => s.replace("://", `://${["user@", "a:b@", "@", ""][int(4)]}`),
      (s) => [" ", "\t", "\n", ""][int(4)] + s,
      (s) => s + [" ", "#x", "?a=b", "/../..", ""][int(5)],
      (s) => s.replace("/o/", ["/%2e%2e/", "/\\/", "/o/", "//"][int(4)]!),
      (s) => s.slice(0, int(s.length + 1)),
    ];
    for (let i = 0; i < 5_000; i++) {
      let url = base;
      for (let m = 0; m < 1 + int(3); m++) url = mutations[int(mutations.length)]!(url);
      let expected: string | null = null;
      if (url.startsWith("https://github.com/")) {
        try {
          const u = new URL(url);
          if (u.origin === "https://github.com" && u.username === "" && u.password === "") {
            expected = url;
          }
        } catch {
          expected = null;
        }
      }
      expect(towerPullRequestHref(url), `RT-17 seed=${seed} iteration=${i} url=${url}`).toBe(
        expected,
      );
    }
  });
});
