import {spawnSync} from "node:child_process";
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
