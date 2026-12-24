import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const DIST = path.resolve(ROOT, "dist");
const ADMIN_ROOT = path.join(DIST, "admin");
const SOURCE_PATH = path.join(ROOT, "supabase/functions/verix-admin-pwa/index.ts");

if (!fs.existsSync(SOURCE_PATH)) {
  throw new Error("Admin PWA Edge Function source is missing");
}
if (!fs.existsSync(ADMIN_ROOT)) {
  throw new Error("Secure Admin PWA build is missing: dist/admin");
}

const source = fs.readFileSync(SOURCE_PATH, "utf8");
const mapMatch = source.match(
  /const FILES = new Map<string,\s*\{[^}]*\}>\(\[([\s\S]*?)\]\);/
);
if (!mapMatch) {
  throw new Error("Could not parse the Admin PWA FILES allowlist");
}

const entriesBlock = mapMatch[1];
const entryPattern = /^\s*\["([^"]+)",\s*\{\s*type:\s*"([^"]+)"(?:,\s*upstreamPath:\s*"([^"]+)")?\s*\}\],?\s*$/gm;
const entries = [...entriesBlock.matchAll(entryPattern)];
const declaredCount = (entriesBlock.match(/^\s*\["/gm) || []).length;

if (entries.length !== declaredCount || entries.length === 0) {
  throw new Error("An Admin PWA allowlist entry is malformed or was not validated");
}

const routes = new Set();
for (const [, route, contentType, upstreamPath] of entries) {
  if (routes.has(route)) throw new Error("Duplicate Admin PWA route: " + route);
  routes.add(route);

  const localSourcePath = path.resolve(ADMIN_ROOT, upstreamPath || route);
  const relativeToDist = path.relative(DIST, localSourcePath);
  if (!relativeToDist || relativeToDist.startsWith("..") || path.isAbsolute(relativeToDist)) {
    throw new Error("Admin PWA upstream path escapes dist/: " + route);
  }
  if (!fs.existsSync(localSourcePath) || !fs.statSync(localSourcePath).isFile()) {
    throw new Error(
      "Admin PWA route has no built upstream file: " + route +
      " -> " + path.relative(DIST, localSourcePath)
    );
  }
  if (!contentType.trim()) throw new Error("Admin PWA route has no content type: " + route);
}

for (const required of [
  "index.html",
  "manifest.webmanifest",
  "sw.js",
  "AI-ACCESS-POLICY.md",
  "assets/admin-icon.svg"
]) {
  if (!routes.has(required)) throw new Error("Required Admin PWA route is missing: " + required);
}

if (/verix-presence-v1\.(?:js|mjs)/.test(source)) {
  throw new Error("Obsolete live-presence asset route remains in the Admin PWA function");
}

console.log(
  "Admin PWA upstream asset validation: OK — " +
  entries.length + " routes resolve to files inside dist/"
);
