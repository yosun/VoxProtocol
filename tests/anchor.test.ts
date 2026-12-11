import {describe, expect, it, vi} from "vitest";
import {submitCommitment} from "@vox/solana";
import {runAnchorOnce} from "../workers/anchor/src/index.js";
import {workerAuthorized} from "../workers/anchor/src/server.js";

vi.mock("@vox/solana", async (importOriginal) => ({
  ...await importOriginal<typeof import("@vox/solana")>(),
  submitCommitment: vi.fn()
}));

describe("anchor worker receipt recovery", () => {
  it.each([true, false])("retains the submitted signature when receipt persistence is ambiguous (persisted=%s)", async (persisted) => {
    vi.stubEnv("VOX_ANCHOR_MODE", "devnet");
    vi.stubEnv("VOX_ANCHOR_SECRET_KEY", "unused-by-mock");
    vi.stubEnv("VOX_ANCHOR_RUN_TIER", "free");
    vi.stubEnv("VOX_GCS_BUCKET", "");
    const submission = vi.mocked(submitCommitment).mockResolvedValue({signature: "known", finalized: false, payload_base64url: "test"});
    const claim = {claim_id: "claim", kind: "BATCH", state: "claimed", authority_id: "vox:anchor:test"};
    const batch = {manifest: {epoch: "2026-12-11Z", root: "a".repeat(64), manifest_hash: "b".repeat(64)}};
    const record = {claim, batch, posts: []};
    const updates: string[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.includes("/uncertain?")) return Response.json({claims: []});
      if (url.endsWith("/claims")) return Response.json(record);
      if (!init?.body) return Response.json(persisted ? {...record, claim: {...claim, state: "submitted"}, batch: {...batch, receipt: {transaction_signature: "known"}}} : record);
      const patch = JSON.parse(String(init.body));
      if (patch.receipt) throw new Error("response lost");
      updates.push(patch.state);
      if (patch.state === "uncertain") expect(patch.transaction_signature).toBe("known");
      return Response.json({...record, claim: {...claim, state: patch.state}});
    });
    try {
      const result = await runAnchorOnce();
      expect(submission).toHaveBeenCalledTimes(1);
      expect(updates).toEqual(persisted ? ["manifested", "submitting"] : ["manifested", "submitting", "uncertain"]);
      if (persisted) expect(result.receipts?.[0].transaction_signature).toBe("known");
      else expect(result.uncertain_claim_ids).toEqual(["claim"]);
    } finally {
      submission.mockReset();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });
});

describe("anchor worker authentication", () => {
  it("requires the explicit token only in token mode", () => {
    expect(workerAuthorized({"x-vox-worker-token": "expected"}, "token", "expected")).toBe(true);
    expect(workerAuthorized({"x-vox-worker-token": "wrong"}, "token", "expected")).toBe(false);
    expect(workerAuthorized({}, "token", undefined)).toBe(false);
  });

  it("delegates IAM mode to the Cloud Run platform and keeps local none mode open", () => {
    expect(workerAuthorized({}, "iam")).toBe(true);
    expect(workerAuthorized({}, "none")).toBe(true);
  });
});
