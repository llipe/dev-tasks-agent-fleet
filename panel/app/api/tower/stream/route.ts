/**
 * S-232 (#500) — `GET /api/tower/stream`: the Control Tower's live signal
 * (spec §6.2, §9; control-tower D-24, `docs/reference/tower-read-contract.md`
 * "Stream").
 *
 * A `text/event-stream` that emits `changed` with `{ repository, seq }` each
 * time a repository's change marker moves (an accepted push, a hide or an
 * unhide; never a rejected push, D-81), and a heartbeat comment every 25 s.
 * It carries no tower content: the page reads the repository again through
 * the read endpoints.
 *
 * Class `api` in the route policy: `proxy.ts` answers a request with no
 * session 401 JSON before this handler runs (ADR-008, PRD AC-23). A tower
 * token is not a read credential. The server holds the one Realtime
 * subscription with the service role; the browser holds no Supabase
 * credential. Route segment config is inline: a stream is never cached or
 * statically rendered. The relay itself is `lib/tower/stream.ts`.
 */

import { randomUUID } from "node:crypto";

import type { NextRequest } from "next/server";

import { createServerClient } from "@/lib/supabase/server";
import { getTowerRepositoryName } from "@/lib/tower/queries";
import { openTowerStream, type TowerMarkerSubscription } from "@/lib/tower/stream";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";
export const runtime = "nodejs";

export async function GET(request: NextRequest): Promise<Response> {
  // One client for this connection: its Realtime socket and the name lookups.
  const client = createServerClient();
  return openTowerStream(
    {
      subscribe: ({ onMarker, onStatus, onSystem }): TowerMarkerSubscription => {
        const channel = client.channel(`tower-stream:${randomUUID()}`);
        channel
          // S-234 DR-1: Realtime confirms (or refuses) the postgres_changes
          // subscription in a `system` message after the join; the relay
          // waits for it before answering 200.
          .on("system", {}, (message: unknown) => onSystem(message))
          .on(
            "postgres_changes",
            { event: "INSERT", schema: "public", table: "tower_change_markers" },
            (payload: { new: Record<string, unknown> }) => onMarker(payload.new),
          )
          .on(
            "postgres_changes",
            { event: "UPDATE", schema: "public", table: "tower_change_markers" },
            (payload: { new: Record<string, unknown> }) => onMarker(payload.new),
          )
          .subscribe((status: string) => onStatus(status));
        return {
          unsubscribe: () => {
            void client.removeChannel(channel).finally(() => {
              void client.realtime.disconnect();
            });
          },
        };
      },
      repositoryName: (id) => getTowerRepositoryName(client, id),
      log: (line) => console.log(JSON.stringify({ route: "tower.stream", ...line })),
    },
    request.signal,
  );
}
