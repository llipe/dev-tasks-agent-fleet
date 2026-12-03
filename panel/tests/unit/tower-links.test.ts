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
  // Independent properties, not a re-implementation of links.ts: whatever is
  // accepted is a plain GitHub https URL, and each breaking mutation of an
  // accepted URL is refused.
  const seed = testSeed(230017);
  const rand = mulberry32(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
  const segment = () =>
    pick(["o", "r", "pull", "1", "a-b", "x_y", "%2e%2e", "..", "%40", "~", "", "Ä"]);
  /** A URL that starts with `https://github.com/` and has a random path, query and fragment. */
  const githubUrl = () =>
    "https://github.com/" +
    Array.from({ length: 1 + int(4) }, segment).join("/") +
    pick(["", "?a=b", "?x=1&y=2", "#frag", "?q#f"]);

  const breaking: [string, (s: string) => string][] = [
    ["port", (s) => s.replace("github.com", `github.com:${pick([443, 80, 8443, 1, 65535])}`)],
    ["userinfo", (s) => s.replace("://", `://${pick(["user@", "a:b@", ":@", "u:@", "git@"])}`)],
    ["leading whitespace", (s) => pick([" ", "\t", "\n", "\r\n", "\u00A0", "\uFEFF"]) + s],
    [
      "scheme",
      (s) => s.replace("https", pick(["http", "HTTPS", "Https", "javascript", "ftp", "ws"])),
    ],
    [
      "host",
      (s) =>
        s.replace(
          "github.com",
          pick([
            "github.com.evil.example",
            "GITHUB.COM",
            "github.co",
            "evil.example",
            "gíthub.com",
            "api.github.com",
          ]),
        ),
    ],
  ];

  it("every accepted URL is itself, under https://github.com/, with no port and no userinfo", () => {
    for (let i = 0; i < 2_500; i++) {
      let url = githubUrl();
      // Mix in arbitrary (possibly breaking) mutations; only acceptance is checked.
      for (let m = 0; m < int(3); m++) url = pick(breaking)[1](url);
      const h = towerPullRequestHref(url);
      if (h === null) continue;
      const at = `RT-17 seed=${seed} iteration=${i} url=${JSON.stringify(url)}`;
      expect(h, at).toBe(url);
      expect(h.startsWith("https://github.com/"), at).toBe(true);
      const u = new URL(h);
      expect(u.protocol, at).toBe("https:");
      expect(u.hostname, at).toBe("github.com");
      expect(u.port, at).toBe("");
      expect(u.username, at).toBe("");
      expect(u.password, at).toBe("");
    }
  });

  it("a breaking mutation of an accepted URL is refused", () => {
    let accepted = 0;
    for (let i = 0; i < 2_500; i++) {
      const url = githubUrl();
      if (towerPullRequestHref(url) === null) continue;
      accepted++;
      const [kind, mutate] = pick(breaking);
      const bad = mutate(url);
      expect(
        towerPullRequestHref(bad),
        `RT-17 seed=${seed} iteration=${i} ${kind}: ${JSON.stringify(bad)}`,
      ).toBeNull();
    }
    // The generator is not degenerate: most plain GitHub URLs are accepted.
    expect(accepted).toBeGreaterThan(2_000);
  });
});
