/**
 * The side panel's source link (S-228 / issue 522; story AC4; FR-18, AC-7;
 * spec §8.5 "Source link rule"; OI-03; G-33; DF-31 pinned here).
 *
 *   https://github.com/{full_name}/blob/{sha}/{source_file}#L{n}
 *
 *   - `source_file: ""` (an external node) → no link.
 *   - The path is split on `/`; empty and `.` segments are dropped, so a
 *     leading `./` or `/` and a doubled `//` disappear. A `..` segment → no
 *     link: the path must name a file inside the repository.
 *   - Every path segment, each part of `full_name` and the SHA go through
 *     `encodeURIComponent`, so a `#`, `?`, `%` or `:` in a path cannot change
 *     the URL's structure and the origin is always `https://github.com`. A
 *     segment that cannot be encoded (a lone UTF-16 surrogate) → no link.
 *   - The `#L{n}` anchor only when `source_location` matches
 *     `^L[1-9][0-9]*$` (G-33). `null`, `""`, absent, `L0`, leading zeros,
 *     ranges (`L12-L20`) and any other shape give the link without an anchor.
 */

export const LINE_ANCHOR = /^L[1-9][0-9]*$/;

function encodePath(parts: readonly string[]): string | null {
  try {
    return parts.map(encodeURIComponent).join("/");
  } catch {
    return null;
  }
}

export function sourceLink(
  fullName: string,
  sha: string,
  sourceFile: string,
  sourceLocation?: string | null,
): string | null {
  if (sourceFile === "") return null;
  const segments = sourceFile.split("/").filter((s) => s !== "" && s !== ".");
  if (segments.length === 0 || segments.includes("..")) return null;

  const repo = encodePath(fullName.split("/"));
  const path = encodePath(segments);
  const commit = encodePath([sha]);
  if (repo === null || path === null || commit === null) return null;

  const anchor =
    typeof sourceLocation === "string" && LINE_ANCHOR.test(sourceLocation)
      ? `#${sourceLocation}`
      : "";
  return `https://github.com/${repo}/blob/${commit}/${path}${anchor}`;
}
