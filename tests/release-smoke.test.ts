import {spawnSync} from "node:child_process";
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {describe, expect, it} from "vitest";

function check(api: string | undefined, failingOrigin: string) {
  const stub = `
    globalThis.fetch = async (url) => {
      console.log("GET", url);
      if (new URL(url).origin === process.env.FAILING_ORIGIN) return new Response("", {status: 503});
      return Response.json(url.endsWith("/v1/health")
        ? {status: "ok", instance_id: "voxprotocol.api"}
        : {status: "ok", network: "solana:mainnet-beta"});
    };
  `;
  return spawnSync(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(stub), "scripts/smoke-production.mjs", "--api-only"], {
    env: {...process.env, VOX_SMOKE_API_URL: api ?? "", FAILING_ORIGIN: failingOrigin}, encoding: "utf8"
  });
}

describe("production API smoke check", () => {
  it("checks lazy chunks and rejects HTML fallbacks and incomplete entry points", () => {
    const root = mkdtempSync(join(tmpdir(), "vox-assets-"));
    try {
      const dist = join(root, "apps/web/dist");
      mkdirSync(join(dist, "assets"), {recursive: true});
      mkdirSync(join(root, "scripts"));
      const script = join(root, "scripts/smoke-production.mjs");
      copyFileSync("scripts/smoke-production.mjs", script);
      const index = '<script src="/assets/main.js"></script><link href="/assets/main.css">';
      writeFileSync(join(dist, "index.html"), index);
      for (const file of ["main.js", "main.css", "checkout.js"]) writeFileSync(join(dist, "assets", file), file);
      const stub = `
        globalThis.fetch = async url => {
          const path = new URL(url).pathname;
          if (path.startsWith("/v1/")) return Response.json({status:"ok",instance_id:"voxprotocol.api",network:"solana:mainnet-beta"});
          if (path === "/") return new Response(process.env.INDEX_HTML);
          const type = path.endsWith(".css") ? "text/css" : "text/javascript";
          if (path === "/assets/checkout.js" && process.env.BROKEN) return new Response("fallback", {headers:{"content-type":"text/html"}});
          return new Response(path.split("/").pop(), {headers:{"content-type":type}});
        };`;
      const run = (html: string, broken = "") => spawnSync(process.execPath, [
        "--import", "data:text/javascript," + encodeURIComponent(stub), script, "--expect-local-assets"
      ], {encoding: "utf8", env: {...process.env, INDEX_HTML: html, BROKEN: broken}});
      expect(run(index).stdout).toContain("passed for 3 frontend asset");
      expect(run(index, "true").stderr).toContain("Unexpected content type for /assets/checkout.js");
      expect(run(index.replace("main.js", "old.js")).stderr).toContain("different assets");
      expect(run('<link href="/assets/main.css">').stderr).toContain("both JavaScript and CSS");
    } finally {
      rmSync(root, {recursive: true, force: true});
    }
  }, 15_000);

  it("validates the candidate while the public API is unavailable", () => {
    const candidate = "https://candidate.run.app";
    const result = check(candidate, "https://vox.gold");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("GET " + candidate + "/v1/health");
    expect(result.stdout).toContain("GET " + candidate + "/v1/realize/solana-rpc");
    expect(result.stdout).not.toContain("https://vox.gold");
  });

  it("fails a public API outage in the post-promotion check", () => {
    const result = check(undefined, "https://vox.gold");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("GET https://vox.gold/v1/health returned HTTP 503");
  });
});
