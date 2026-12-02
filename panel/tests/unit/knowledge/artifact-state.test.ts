import { describe, expect, it } from "vitest";

import {
  artifactErrorCode,
  graphEnvelopeToArtifactState,
  GRAPH_EXPECTED_PATH,
  GUIDE_EXPECTED_PATH,
} from "@/lib/knowledge/artifact-state";
import { GRAPH_PATH } from "@/lib/knowledge/graph";
import { CredentialError, TokenScopeError, UpstreamError } from "@/lib/github/errors";
import { NotPresentError } from "@/lib/knowledge/errors";

/**
 * S-225 (#519) — the graph route envelope ↔ `ArtifactState` contract (CT-04,
 * Layer 2) and the page's error-to-code mapping.
 *
 * CT-04: each status/code pair the S-224 graph route answers with maps to
 * exactly one `ArtifactState` variant and carries its fields; `GRAPH_UPSTREAM`
 * and `GRAPH_INTERNAL` map to `error`; a bad id or SHA (`GRAPH_NOT_FOUND`) and
 * the route's own 401 never map to `not-present` (RF-06). S-227 consumes this
 * mapping from the client; S-225 owns it.
 */

describe("graphEnvelopeToArtifactState (CT-04)", () => {
  it("uses the route's own graph path", () => {
    expect(GRAPH_EXPECTED_PATH).toBe(GRAPH_PATH);
    expect(GUIDE_EXPECTED_PATH).toBe("docs/field-guide/index.html");
  });

  it("404 GRAPH_NOT_PRESENT → not-present naming docs/graph/graph.json", () => {
    expect(graphEnvelopeToArtifactState(404, { code: "GRAPH_NOT_PRESENT" })).toEqual({
      variant: "not-present",
      path: "docs/graph/graph.json",
    });
  });

  it("413 GRAPH_TOO_LARGE → too-large with bytes and the 15 MiB cap", () => {
    expect(graphEnvelopeToArtifactState(413, { code: "GRAPH_TOO_LARGE", bytes: 15728641 })).toEqual(
      { variant: "too-large", bytes: 15728641, capBytes: 15728640 },
    );
  });

  it("422 GRAPH_UNSUPPORTED → unsupported with found and supported", () => {
    expect(
      graphEnvelopeToArtifactState(422, { code: "GRAPH_UNSUPPORTED", found: 2, supported: [1] }),
    ).toEqual({ variant: "unsupported", found: 2, supported: [1] });
  });

  it("422 GRAPH_UNSUPPORTED with a non-scalar found renders it as JSON text", () => {
    expect(
      graphEnvelopeToArtifactState(422, {
        code: "GRAPH_UNSUPPORTED",
        found: { v: 1 },
        supported: [1],
      }),
    ).toEqual({ variant: "unsupported", found: '{"v":1}', supported: [1] });
  });

  it("422 GRAPH_MALFORMED → malformed with the path", () => {
    expect(
      graphEnvelopeToArtifactState(422, { code: "GRAPH_MALFORMED", path: "/nodes/3" }),
    ).toEqual({ variant: "malformed", path: "/nodes/3" });
  });

  it.each([
    [502, "GRAPH_UPSTREAM"],
    [500, "GRAPH_INTERNAL"],
    [404, "GRAPH_NOT_FOUND"],
    [401, "GRAPH_UNAUTHORIZED"],
  ])("%i %s → error carrying the code, never not-present", (status, code) => {
    expect(graphEnvelopeToArtifactState(status, { code })).toEqual({ variant: "error", code });
  });

  it("an unknown or missing body → error with an HTTP code", () => {
    expect(graphEnvelopeToArtifactState(503, null)).toEqual({
      variant: "error",
      code: "HTTP_503",
    });
    expect(graphEnvelopeToArtifactState(404, "nope")).toEqual({
      variant: "error",
      code: "HTTP_404",
    });
  });

  it("a code with the wrong fields falls back to error, never a half-filled variant", () => {
    expect(graphEnvelopeToArtifactState(413, { code: "GRAPH_TOO_LARGE" })).toEqual({
      variant: "error",
      code: "GRAPH_TOO_LARGE",
    });
    expect(graphEnvelopeToArtifactState(422, { code: "GRAPH_MALFORMED", path: 3 })).toEqual({
      variant: "error",
      code: "GRAPH_MALFORMED",
    });
    expect(
      graphEnvelopeToArtifactState(422, { code: "GRAPH_UNSUPPORTED", found: 2, supported: "1" }),
    ).toEqual({ variant: "error", code: "GRAPH_UNSUPPORTED" });
  });

  it("a code that does not match its status falls back to error", () => {
    expect(graphEnvelopeToArtifactState(200, { code: "GRAPH_NOT_PRESENT" })).toEqual({
      variant: "error",
      code: "GRAPH_NOT_PRESENT",
    });
  });
});

describe("artifactErrorCode", () => {
  it("keeps the stable code of the read-path errors", () => {
    expect(artifactErrorCode(new CredentialError("INSTALLATION_KEY_UNAVAILABLE"))).toBe(
      "INSTALLATION_KEY_UNAVAILABLE",
    );
    expect(artifactErrorCode(new UpstreamError("HEAD_UNRESOLVED", 404))).toBe("HEAD_UNRESOLVED");
    expect(artifactErrorCode(new TokenScopeError())).toBe("TOKEN_SCOPE_REJECTED");
    expect(artifactErrorCode(new NotPresentError())).toBe("NOT_PRESENT");
  });

  it("never echoes the message of an unknown error", () => {
    const err = new Error("ghs_SECRET arn:aws:secretsmanager:x");
    expect(artifactErrorCode(err)).toBe("KNOWLEDGE_INTERNAL");
    expect(artifactErrorCode("boom")).toBe("KNOWLEDGE_INTERNAL");
    expect(artifactErrorCode({ code: "ghs_token value" })).toBe("KNOWLEDGE_INTERNAL");
  });
});
