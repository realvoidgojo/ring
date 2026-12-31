import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

const pg = new PGlite({ extensions: { vector } });
for (const file of readdirSync("backend/migrations").filter((f) => f.endsWith(".sql")).sort()) {
  await pg.exec(readFileSync(`backend/migrations/${file}`, "utf8"));
}

const userA = "00000000-0000-4000-8000-000000000001";
const userB = "00000000-0000-4000-8000-000000000002";
const embedding = JSON.stringify(Array(768).fill(1));

await pg.query(
  "insert into users(id, google_sub, email, display_name) values ($1, 'sub-a', 'a@example.com', 'User A'), ($2, 'sub-b', 'b@example.com', 'User B')",
  [userA, userB]
);

await pg.query(
  "insert into memory_vectors(user_id, kind, id, payload, embedding) values ($1, 'node', 'x', '{\"summary\":\"alpha\", \"source\":\"explicit\", \"created_at\":\"2026-12-26T00:00:00Z\"}', $3), ($2, 'node', 'x', '{\"summary\":\"beta\", \"source\":\"explicit\", \"created_at\":\"2026-12-26T00:00:00Z\"}', $3)",
  [userA, userB, embedding]
);

await pg.query(
  "insert into conversations(user_id, transcript, summary) values ($1, 'You: Spare key is in green toolbox\nYou: Bike is CobaltTrail', 'Bike chat')",
  [userA]
);

await pg.query(
  "insert into memory_profiles(user_id, profile) values ($1, '{\"facts\":[\"Bike is CobaltTrail\"],\"_suppressed\":[\"spare key is in green toolbox\"]}'::jsonb)",
  [userA]
);

// Verify Milestone 4 suppressed-memory exclusion in search_user_context SQL against real Postgres + pgvector.
const recallRes = await pg.query(
  `
  WITH evidence AS (
      SELECT v.id::text AS id,
             v.user_id AS owner_id,
             coalesce(nullif(v.payload->>'source', ''), 'explicit_node') AS source,
             (v.payload->>'user_corrected' = 'true') AS is_corrected,
             jsonb_build_object('text', v.payload->>'summary') AS payload,
             v.embedding,
             v.created_at
      FROM memory_vectors v
      WHERE v.user_id = $1 AND v.kind = 'node'
        AND (v.payload->>'source' = 'explicit' OR v.payload->>'user_corrected' = 'true')
      UNION ALL
      SELECT c.id::text AS id,
             c.user_id AS owner_id,
             'conversation_turn' AS source,
             false AS is_corrected,
             jsonb_build_object('text', left(line, 900)) AS payload,
             NULL::vector,
             c.created_at
      FROM conversations c
      CROSS JOIN LATERAL regexp_split_to_table(c.transcript, chr(10)) AS line
      WHERE c.user_id = $1 AND line LIKE 'You: %%'
  ), filtered AS (
      SELECT e.id, e.source, e.payload
      FROM evidence e
      WHERE (
          (e.source IN ('explicit', 'explicit_node') OR e.is_corrected)
          AND NOT EXISTS (
              SELECT 1
              FROM memory_profiles p,
                   LATERAL jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(p.profile->'_suppressed') = 'array' THEN p.profile->'_suppressed' ELSE '[]'::jsonb END
                   ) AS val
              WHERE p.user_id = e.owner_id
                AND lower(trim(regexp_replace(coalesce(e.payload->>'text', ''), '\\s+', ' ', 'g')))
                  = lower(trim(regexp_replace(val, '\\s+', ' ', 'g')))
          )
      ) OR (
          e.source IN ('conversation_chunk', 'conversation_turn')
          AND NOT EXISTS (
              SELECT 1
              FROM memory_profiles p,
                   LATERAL jsonb_array_elements_text(
                       CASE WHEN jsonb_typeof(p.profile->'_suppressed') = 'array' THEN p.profile->'_suppressed' ELSE '[]'::jsonb END
                   ) AS val
              WHERE p.user_id = e.owner_id
                AND length(trim(regexp_replace(val, '\\s+', ' ', 'g'))) >= 4
                AND strpos(
                    lower(trim(regexp_replace(coalesce(e.payload->>'text', ''), '\\s+', ' ', 'g'))),
                    lower(trim(regexp_replace(val, '\\s+', ' ', 'g')))
                ) > 0
          )
      )
  )
  SELECT id, source, payload FROM filtered
  `,
  [userA]
);
assert.equal(recallRes.rows.some((r) => String(r.payload.text).includes("green toolbox")), false);
assert.equal(recallRes.rows.some((r) => String(r.payload.text).includes("CobaltTrail")), true);
assert.equal(recallRes.rows.some((r) => String(r.payload.text) === "alpha"), true);

const matches = await pg.query(
  "select * from match_vectors($1, 'node', $2, 5)",
  [userA, embedding]
);
assert.equal(matches.rows.length, 1);
assert.equal(matches.rows[0].payload.summary, "alpha");
assert.ok(matches.rows[0].score > 0.99);

const listAll = await pg.query(
  "select * from match_vectors($1, 'node', null, 5)",
  [userA]
);
assert.equal(listAll.rows.length, 1);
assert.equal(listAll.rows[0].score, 0);

const wf = await pg.query(
  "insert into workflows(user_id, status, goal, plan) values ($1, 'awaiting_approval', 'Check mail', '{}'::jsonb) returning id",
  [userA]
);
await pg.query(
  "insert into workflow_steps(workflow_id, step_id, user_id, step_order, action, args, mode, idempotency_key, status) values ($1, 's1', $2, 0, 'mail_list', '{}'::jsonb, 'read', 'k1', 'succeeded')",
  [wf.rows[0].id, userA]
);

// Verify Google Tasks schema extensions, defaults, and account-scoped uniqueness
await pg.query(
  "insert into google_tokens(user_id, enabled_tasks, tasks_selected_list_ids, tasks_default_list_id) values ($1, true, ARRAY['list-ring'], 'list-ring')",
  [userA]
);
await pg.query(
  "insert into tasks(user_id, title, status, google_task_id, google_tasklist_id, google_tasklist_title, sync_status, source) values ($1, 'Check bike tire pressure', 'in_progress', 'gt-1', 'list-ring', 'Ring', 'synced', 'google')",
  [userA]
);
await assert.rejects(
  pg.query(
    "insert into tasks(user_id, title, google_task_id, google_tasklist_id) values ($1, 'Duplicate', 'gt-1', 'list-ring')",
    [userA]
  )
);
// Same google_task_id under userB must succeed (tenant isolation)
await pg.query(
  "insert into tasks(user_id, title, google_task_id, google_tasklist_id) values ($1, 'User B task', 'gt-1', 'list-ring')",
  [userB]
);

await pg.query("delete from users where id = $1", [userA]);
const remaining = await pg.query("select count(*)::int as c from memory_vectors where user_id = $1", [userA]);
assert.equal(remaining.rows[0].c, 0);
const remainingWf = await pg.query("select count(*)::int as c from workflows where user_id = $1", [userA]);
assert.equal(remainingWf.rows[0].c, 0);
const remainingSteps = await pg.query("select count(*)::int as c from workflow_steps where user_id = $1", [userA]);
assert.equal(remainingSteps.rows[0].c, 0);
const remainingTasks = await pg.query("select count(*)::int as c from tasks where user_id = $1", [userA]);
assert.equal(remainingTasks.rows[0].c, 0);

await pg.close();
console.log("Migration, pgvector, workflow tables, Google Tasks schema, tenant isolation and cascade passed");
