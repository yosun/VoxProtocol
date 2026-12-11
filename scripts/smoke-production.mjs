#!/usr/bin/env node

import {createHash} from "node:crypto";
import {readFile, readdir} from "node:fs/promises";
import {resolve, sep} from "node:path";
import {fileURLToPath} from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const args = new Set(process.argv.slice(2));
const apiOnly = args.has("--api-only");
const checkLocalAssets = args.has("--expect-local-assets");
const candidateApi = process.env.VOX_SMOKE_API_URL?.replace(/\/+$/, "");
const publicOrigin = "https://vox.gold";

async function get(url) {
  const response = await fetch(url, {signal: AbortSignal.timeout(15_000), redirect: "follow"});
  if (!response.ok) throw new Error(`GET ${url} returned HTTP ${response.status}`);
  return response;
}

async function checkHealth(url, label) {
  const response = await get(url);
  const health = await response.json();
  if (health.status !== "ok" || health.instance_id !== "voxprotocol.api") {
    throw new Error(`${label} did not identify the production API instance: ${JSON.stringify({status: health.status, instance_id: health.instance_id})}`);
  }
  process.stdout.write(`${label}: healthy (${health.instance_id})\n`);
}

async function checkCheckoutRpc(origin) {
  const response = await get(`${origin}/v1/realize/solana-rpc`);
  const health = await response.json();
  if (health.status !== "ok" || health.network !== "solana:mainnet-beta") throw new Error("Checkout RPC did not verify the configured Mainnet genesis");
  process.stdout.write("Checkout RPC: healthy (read-only Mainnet genesis probe)\n");
}

const apiOrigin = candidateApi || publicOrigin;
await checkHealth(`${apiOrigin}/v1/health`, candidateApi ? "Cloud Run candidate" : "vox.gold production API");
await checkCheckoutRpc(apiOrigin);

if (apiOnly) process.exit(0);

const rootResponse = await get(`${publicOrigin}/`);
const html = await rootResponse.text();
function entryAssets(document) {
  return new Set([...document.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))(?:\?[^"']*)?["']/g)].map((match) => match[1]));
}
const assets = entryAssets(html);
if (!Array.from(assets).some((path) => path.endsWith(".js")) || !Array.from(assets).some((path) => path.endsWith(".css"))) {
  throw new Error("vox.gold root must reference both JavaScript and CSS");
}
if (checkLocalAssets) {
  const dist = resolve(root, "apps/web/dist");
  const expected = entryAssets(await readFile(resolve(dist, "index.html"), "utf8"));
  if (assets.size !== expected.size || [...expected].some((path) => !assets.has(path))) {
    throw new Error("The public page references different assets from the production build");
  }
  // Checkout, wallets and messaging are lazy imports, absent from index.html.
  for (const name of await readdir(resolve(dist, "assets"), {recursive: true})) {
    if (/\.(?:js|css)$/.test(name)) assets.add(`/assets/${name}`);
  }
}

for (const assetPath of assets) {
  const assetUrl = new URL(assetPath, publicOrigin);
  const response = await get(assetUrl);
  const mediaType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (assetPath.endsWith(".css") ? mediaType !== "text/css" : !["application/javascript", "text/javascript"].includes(mediaType)) {
    throw new Error(`Unexpected content type for ${assetPath}: ${mediaType}`);
  }
  const remote = Buffer.from(await response.arrayBuffer());
  if (remote.length === 0) throw new Error(`Asset ${assetPath} was empty`);
  if (checkLocalAssets) {
    const relative = decodeURIComponent(assetUrl.pathname).replace(/^\//, "");
    const localPath = resolve(root, "apps/web/dist", relative);
    if (!localPath.startsWith(`${resolve(root, "apps/web/dist")}${sep}`)) throw new Error(`Unsafe asset path ${assetPath}`);
    const local = await readFile(localPath);
    const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
    if (digest(remote) !== digest(local)) throw new Error(`Deployed asset ${assetPath} does not match this production build`);
  }
  process.stdout.write(`vox.gold asset: ${assetPath} (${remote.length} bytes)\n`);
}

process.stdout.write(`Production smoke passed for ${assets.size} frontend asset(s). No write or payment endpoints were called.\n`);
