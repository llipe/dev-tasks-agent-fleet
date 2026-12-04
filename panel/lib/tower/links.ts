/**
 * S-230 (#498) — the pull-request link rule (S-230-AC-8, spec §12). A pushed
 * URL is untrusted text: it becomes a link only when it starts with
 * `https://github.com/` and parses to origin `https://github.com`. Anything
 * else (another scheme or host, a look-alike host, user info, a port, leading
 * whitespace, `javascript:`, `null`) gets no link, and the page shows the
 * pull request's number as text. Client-safe and pure.
 */

const PREFIX = "https://github.com/";
const ORIGIN = "https://github.com";

/** The `href` for a pull request's `url`, or null when it must not be a link. */
export function towerPullRequestHref(url: unknown): string | null {
  if (typeof url !== "string" || !url.startsWith(PREFIX)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.origin !== ORIGIN || parsed.username !== "" || parsed.password !== "") return null;
  return url;
}
