import fs from "node:fs";
import assert from "node:assert/strict";

const gatePath = "supabase/functions/verix-gate-v1/index.ts";
const migrationPath = "supabase/migrations/20261224120000_restrict_internal_rpcs_to_service_role.sql";
const gate = fs.readFileSync(gatePath, "utf8");
const migration = fs.readFileSync(migrationPath, "utf8");

const lookupStart = gate.indexOf("async function isBuildRegistered(");
assert.notEqual(lookupStart, -1, "Gate build authorization lookup must exist");
const lookupEnd = gate.indexOf("\n}\n", lookupStart);
assert.notEqual(lookupEnd, -1, "Gate build authorization lookup must be closed");
const lookup = gate.slice(lookupStart, lookupEnd);

assert.match(lookup, /const apiKey\s*=\s*SERVICE_KEY\s*;/);
assert.doesNotMatch(lookup, /SUPABASE_ANON_KEY|SUPABASE_PUBLISHABLE_KEY/);
assert.match(lookup, /Authorization:\s*"Bearer "\s*\+\s*apiKey/);

for (const signature of [
  "public.verix2_is_build_authorized(text)",
  "public.verix2_consume_rate_limit(text, integer, integer)"
]) {
  const escaped = signature.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const revoke = new RegExp(
    "REVOKE\\s+ALL\\s+ON\\s+FUNCTION\\s+" + escaped +
    "\\s+FROM\\s+PUBLIC\\s*,\\s*anon\\s*,\\s*authenticated",
    "i"
  );
  const grant = new RegExp(
    "GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+" + escaped +
    "\\s+TO\\s+service_role",
    "i"
  );
  assert.match(migration, revoke, "Browser roles must be revoked from " + signature);
  assert.match(migration, grant, "Server role must retain execution on " + signature);
}

assert.doesNotMatch(
  migration,
  /GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION[^;]+TO\\s+[^;]*(?:PUBLIC|anon|authenticated)/i,
  "No internal RPC may be granted to a browser role"
);

console.log("Internal Gate RPC service-role contract: OK");
