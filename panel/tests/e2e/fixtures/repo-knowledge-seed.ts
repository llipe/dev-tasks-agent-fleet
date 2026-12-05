/**
 * Seeds the S-229 fixture installation and repositories (`fixture/{name}`) the
 * GitHub stub answers for (`tests/e2e/github-stub.ts`).
 *
 * Every call to `seedFixtureRepo` inserts a NEW repository row with a random
 * suffix (`fixture/guide-1a2b3c4d`) unless `exact` is set: the panel caches the
 * token, HEAD (60 s), staleness and file bytes per repository id, so a scenario
 * that injects a fault or counts stub calls needs an id the server has never
 * seen. The stub maps the suffixed name back to its fixture.
 *
 * `cleanupFixtureRepos` deletes the rows this module created and the
 * installation once no repository references it, so the shared catalog other
 * specs count (`tower-repositories.spec.ts`) is left as it was.
 */

import { randomBytes } from "node:crypto";

import {
  FIXTURE_OWNER,
  FIXTURE_REPOS,
  STUB_APP_ID,
  STUB_INSTALLATION_ID,
  STUB_KEY_ARN,
  fixtureHeadSha,
} from "../github-stub";
import { withDb } from "./seed";

export type FixtureName = keyof typeof FIXTURE_REPOS;

export interface SeededFixtureRepo {
  id: string;
  /** `fixture/{repo}`. */
  fullName: string;
  /** The repository name the stub sees (`guide-1a2b3c4d`). */
  repo: string;
  /** The HEAD SHA the stub reports for it. */
  head: string;
}

const created: string[] = [];

async function ensureInstallation(): Promise<string> {
  return withDb(async (c) => {
    const res = await c.query<{ id: string }>(
      `insert into github_installations (github_org_slug, installation_id, app_id, private_key_secret_arn, is_enabled)
       values ($1, $2, $3, $4, true)
       on conflict (installation_id) do update
         set private_key_secret_arn = excluded.private_key_secret_arn, is_enabled = true
       returning id`,
      [FIXTURE_OWNER, STUB_INSTALLATION_ID, STUB_APP_ID, STUB_KEY_ARN],
    );
    return res.rows[0]!.id;
  });
}

export async function seedFixtureRepo(
  name: FixtureName,
  opts: { exact?: boolean } = {},
): Promise<SeededFixtureRepo> {
  const installation = await ensureInstallation();
  const repo = opts.exact ? name : `${name}-${randomBytes(4).toString("hex")}`;
  const fullName = `${FIXTURE_OWNER}/${repo}`;
  const id = await withDb(async (c) => {
    const res = await c.query<{ id: string }>(
      `insert into repositories (installation_id, full_name, default_branch, is_enabled)
       values ($1, $2, 'main', true)
       on conflict (installation_id, full_name) do update set archived_at = null
       returning id`,
      [installation, fullName],
    );
    return res.rows[0]!.id;
  });
  created.push(id);
  return { id, fullName, repo, head: fixtureHeadSha(repo) };
}

export async function cleanupFixtureRepos(): Promise<void> {
  const ids = created.splice(0);
  await withDb(async (c) => {
    if (ids.length > 0) {
      const runs = `select id from runs where repository_id = any($1::uuid[])`;
      await Promise.all(
        ["run_events", "run_artifacts", "run_steps"].map((child) =>
          c.query(`delete from ${child} where run_id in (${runs})`, [ids]),
        ),
      );
      await c.query(`delete from runs where repository_id = any($1::uuid[])`, [ids]);
      await c.query(`delete from repositories where id = any($1::uuid[])`, [ids]);
    }
    await c.query(
      `delete from github_installations i
        where i.installation_id = $1
          and not exists (select 1 from repositories r where r.installation_id = i.id)`,
      [STUB_INSTALLATION_ID],
    );
  });
}
