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
  "insert into memory_vectors(user_id, kind, id, payload, embedding) values ($1, 'node', 'x', '{\"summary\":\"alpha\"}', $3), ($2, 'node', 'x', '{\"summary\":\"beta\"}', $3)",
  [userA, userB, embedding]
);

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

await pg.query("delete from users where id = $1", [userA]);
const remaining = await pg.query("select count(*)::int as c from memory_vectors where user_id = $1", [userA]);
assert.equal(remaining.rows[0].c, 0);

await pg.close();
console.log("Migration, pgvector, tenant isolation and cascade passed");
