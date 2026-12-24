import fs from "node:fs";
import assert from "node:assert/strict";

const app = fs.readFileSync("verix-app.html", "utf8");
const proxy = fs.readFileSync("supabase/functions/asf-proxy-v1/index.ts", "utf8");

const fetchStart = app.indexOf("var res = await fetch(ASF_PROXY_URL,");
assert.notEqual(fetchStart, -1, "Browser ASF fetch call must exist");

const fetchEnd = app.indexOf("\n            });", fetchStart);
assert.notEqual(fetchEnd, -1, "Browser ASF fetch options must be closed");
const fetchBlock = app.slice(fetchStart, fetchEnd);

assert.match(
  fetchBlock,
  /['"]X-Verix-Build-Id['"]\s*:\s*window\.VERIX_BUILD_ID\s*\|\|\s*['"]1\.5-sec-20261008-a['"]/,
  "Browser fetch must send the Gate-approved build ID"
);
assert.match(
  fetchBlock,
  /['"]X-Verix-Client-Token['"]\s*:\s*securityTokenASF/,
  "Browser fetch must send the Gate-issued client token"
);

const xhrStart = app.indexOf("xhr.open('POST', ASF_PROXY_URL, false)");
assert.notEqual(xhrStart, -1, "Windows WinHTTP ASF call must exist");
const xhrEnd = app.indexOf("xhr.send(requestBody)", xhrStart);
assert.notEqual(xhrEnd, -1, "Windows WinHTTP ASF request must be closed");
const xhrBlock = app.slice(xhrStart, xhrEnd);
assert.match(xhrBlock, /setRequestHeader\('X-Verix-Build-Id'/);
assert.match(xhrBlock, /setRequestHeader\('X-Verix-Client-Token'/);

const cors = proxy.match(/['"]Access-Control-Allow-Headers['"]\s*:\s*['"]([^'"]+)['"]/i);
assert.ok(cors, "ASF relay must declare Access-Control-Allow-Headers");
const allowedHeaders = cors[1].toLowerCase().split(",").map(value => value.trim());
assert.ok(allowedHeaders.includes("x-verix-build-id"), "ASF CORS must allow X-Verix-Build-Id");
assert.ok(allowedHeaders.includes("x-verix-client-token"), "ASF CORS must allow X-Verix-Client-Token");

console.log("ASF browser/WinHTTP security headers and relay CORS allowlist: OK");
