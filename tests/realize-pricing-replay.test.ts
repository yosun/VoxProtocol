import {afterEach, describe, expect, it} from "vitest";
import {createHuman} from "@vox/identity";
import {parseSecretKey, signRealizeClientRequest, type RealizeQuoteV1} from "@vox/protocol";
import {buildApp} from "../apps/api/src/app.js";
import {MemoryStore} from "../apps/api/src/store.js";
import {realizeCanonicalHash} from "../apps/api/src/realize-engine.js";
import type {RealizeCommissionRecord} from "../apps/api/src/types.js";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(async () => { await app?.close(); app = undefined; });

describe("pricing replay after a split write", () => {
  it.each([
    ["solana:mainnet-beta", "DRAFT", 503],
    ["solana:mainnet-beta", "QUOTED", 200],
    ["solana:mainnet-beta", "FUNDED", 200],
    ["solana:devnet", "DRAFT", 200]
  ] as const)("handles %s %s as HTTP %i", async (network, state, expectedStatus) => {
    const store = new MemoryStore();
    const human = createHuman({display_name: "Quote replay", handle: "quote-replay", description: "test"});
    await store.registerHuman(human.registration);
    const now = new Date().toISOString();
    const body = {protocol_version: "realize/1", request_id: "pricing:replay", commission_id: "commission:replay", requester_id: human.registration.human_id, creator_id: "creator:replay", capability_id: "video:short-form", requested_generation_parameters: {concept: "A test scene"}, requested_at: now};
    const quote = {quote_id: "quote:replay", pricing_request_id: body.request_id, pricing_request_hash: realizeCanonicalHash(body, "vox.realize.pricing.request.v1"), commission_id: body.commission_id, network_id: network, payout_configuration_version: 1, issued_at: now} as RealizeQuoteV1;
    const commission: RealizeCommissionRecord = {commission: {protocol_version: "realize/1", commission_id: body.commission_id, commissioner_id: body.requester_id, creator_id: body.creator_id, capability_id: body.capability_id, requested_generation_parameters: body.requested_generation_parameters, rights_agreement_reference: "rights:replay", state, payment_state: state === "FUNDED" ? "captured" : "not_started", fulfillment_state: "not_started", ...(state !== "DRAFT" ? {quote_id: quote.quote_id} : {}), ...(state === "FUNDED" ? {accepted_quote_hash: "a".repeat(64)} : {}), created_at: now, updated_at: now}, payout_configuration_version: 1, settlement_status: "not_started", created_at: now, updated_at: now};
    await store.createRealizeCommission(commission);
    // Reproduce the first successful write with no corresponding commission update.
    await store.createRealizeQuote(quote);
    app = await buildApp({store, instanceSecretKey: new Uint8Array(32).fill(7)});
    const path = "/v1/realize/pricing-requests";
    const signature = signRealizeClientRequest({method: "POST", path, principal_id: body.requester_id, issued_at: now, body}, parseSecretKey(human.key_material.identitySecretKey));
    const response = await app.inject({method: "POST", url: path, payload: body, headers: {"x-vox-realize-human-id": body.requester_id, "x-vox-realize-timestamp": now, "x-vox-realize-signature": signature}});
    expect(response.statusCode, response.body).toBe(expectedStatus);
    if (expectedStatus === 503) {
      expect(response.json()).toMatchObject({code: "price_unavailable", error: expect.stringContaining("fresh quote")});
      expect((await store.getRealizeCommission(body.commission_id))?.commission).toMatchObject({state: "DRAFT"});
    } else {
      expect(response.json().quotes[0].quote_id).toBe(quote.quote_id);
      expect((await store.getRealizeCommission(body.commission_id))?.commission.state).toBe(state === "DRAFT" ? "QUOTED" : state);
    }
  });
});
