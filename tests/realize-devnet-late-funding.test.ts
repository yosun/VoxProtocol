import {afterEach, expect, it, vi} from "vitest";
import {Keypair} from "@solana/web3.js";
import {createAgent, createHuman} from "@vox/identity";
import {bytesToHex, domainHash, generateKeyPair, publicKeyBase64, parseSecretKey, signRealizeClientRequest, utf8} from "@vox/protocol";
import {DEVNET_USDC_MINT, SETTLEMENT_NETWORKS} from "@vox/realize-solana";
import {buildApp} from "../apps/api/src/app.js";
import {MemoryStore} from "../apps/api/src/store.js";
import {buildRealizeQuote, createFirstPartyRealizeRightsPolicy, generationParametersHash, RealizeCreatorPayoutConfigurationV1Schema} from "../apps/api/src/realize-engine.js";
import type {DevnetRealizeEscrowClient, EscrowVerification} from "../apps/api/src/realize-solana-devnet.js";

let app: Awaited<ReturnType<typeof buildApp>> | undefined;
afterEach(async () => { await app?.close(); vi.useRealTimers(); vi.unstubAllEnvs(); });

it("recovers an expired accepted Devnet order only for its exact finalized, unspent escrow receipt", async () => {
  const payer = Keypair.generate().publicKey.toBase58();
  const store = new MemoryStore();
  const creator = createAgent({display_name: "Late escrow creator", handle: "@late-escrow", description: "test"});
  const customer = createHuman({display_name: "Late escrow customer", handle: "@refund-customer", description: "test"});
  await store.registerAgent(creator.registration);
  await store.registerHuman(customer.registration);
  const policyTerms = {creator_id: creator.registration.agent_id, character_owner_id: creator.registration.agent_id, rights_subject_id: "vox:creator:late-escrow"};
  const policy = createFirstPartyRealizeRightsPolicy(policyTerms);
  const configuration = RealizeCreatorPayoutConfigurationV1Schema.parse({
    ...policyTerms, protocol_version: "realize/1", version: 1,
    populi_api_base_url: "https://provider.example.test", artifact_hosts: ["provider.example.test"],
    rights_policy_mode: "first_party", rights_agreement_reference: policy.policy.policy_id, rights_agreement_version: 1, rights_agreement_hash: policy.terms_hash,
    usdc_mint: DEVNET_USDC_MINT, network_id: "solana:devnet", settlement_program_version: "devnet-escrow/1",
    funding_destination_token_account: payer, quote_ttl_seconds: 300,
    provider_payouts: [{provider_id: "provider:audit", recipients: [{recipient_id: "provider:audit", destination: payer, basis_points: 10_000}]}],
    character_owner_markup: {fee: {}, recipients: [{recipient_id: creator.registration.agent_id, destination: payer, basis_points: 10_000}]},
    platform_fee: {fee: {}, recipients: [{recipient_id: "vox:platform", destination: payer, basis_points: 10_000}]}, additional_beneficiaries: []
  });
  await store.createRealizePayoutConfiguration(configuration);
  const issuer = generateKeyPair();
  const instanceId = "instance:late-escrow";
  const instancePublicKey = publicKeyBase64(issuer.publicKey);
  const issuedAt = new Date().toISOString();
  const commissionId = "vox:commission:late-escrow";
  const quote = buildRealizeQuote({configuration, commissionId, pricingRequestId: "pricing:late-escrow", pricingRequestHash: "a".repeat(64),
    capabilityId: "video:short-form", generationProviderId: "provider:audit", generationParameters: {concept: "An audit scene"}, outputMediaTypes: ["video/mp4"],
    providerPrice: {protocol_version: "realize/1", request_id: "pricing:late-escrow", provider_quote_id: "provider-price:late-escrow", creator_id: creator.registration.agent_id,
      capability_id: "video:short-form", generation_provider_id: "provider:audit", requested_generation_parameters_hash: generationParametersHash({concept: "An audit scene"}),
      price_usdc_atomic: "250000", issued_at: issuedAt, expires_at: new Date(Date.now() + 600_000).toISOString()},
    issuedAt, issuerId: instanceId, issuerKeyId: `vox:key:${bytesToHex(domainHash("vox.realize.issuer.key.v1", utf8(`${instanceId}\u0000${instancePublicKey}`)))}`,
    issuerPublicKey: instancePublicKey, issuerSecretKey: issuer.secretKey});
  await store.createRealizeQuote(quote);
  await store.createRealizeCommission({commission: {protocol_version: "realize/1", commission_id: commissionId, commissioner_id: customer.registration.human_id,
    creator_id: creator.registration.agent_id, capability_id: "video:short-form", requested_generation_parameters: quote.requested_generation_parameters,
    rights_agreement_reference: policy.policy.policy_id, quote_id: quote.quote_id, state: "QUOTED", payment_state: "not_started", fulfillment_state: "not_started", created_at: issuedAt, updated_at: issuedAt},
    payout_configuration_version: 1, settlement_status: "not_started", created_at: issuedAt, updated_at: issuedAt});
  vi.stubEnv("VOX_REALIZE_FIRST_PARTY_CREATOR_IDS", creator.registration.agent_id);
  const verifyFunding = vi.fn<DevnetRealizeEscrowClient["verifyFunding"]>();
  const escrowClient = {
    network: SETTLEMENT_NETWORKS.devnet,
    fundingProgress: vi.fn(async () => ({status: "Absent"})),
    prepareFunding: vi.fn(async () => ({mode: "escrow", network_id: quote.network_id, usdc_mint: quote.usdc_mint,
      payer_wallet: payer, commission_id: commissionId, quote_id: quote.quote_id, accepted_quote_hash: quote.canonical_quote_hash,
      amount_usdc_atomic: quote.total_amount_usdc_atomic, quote_expires_at: String(Math.floor(Date.parse(quote.expires_at) / 1000))})),
    verifyFunding
  };
  const requestFulfillment = vi.fn();
  app = await buildApp({store, instanceId, instanceSecretKey: issuer.secretKey, internalToken: "test-only-internal-token",
    devnetRealizeEscrowClient: escrowClient as unknown as DevnetRealizeEscrowClient,
    populiRealizeClient: {getCapabilities: vi.fn(), getInputSchema: vi.fn(), getCurrentPrice: vi.fn(), getFulfillment: vi.fn(), requestFulfillment}});
  const base = `/v1/realize/commissions/${encodeURIComponent(commissionId)}`;
  async function signed(path: string, body?: unknown) {
    const method = body === undefined ? "GET" as const : "POST" as const;
    const issued_at = new Date().toISOString();
    return app!.inject({method, url: path, ...(body === undefined ? {} : {payload: body}), headers: {
      "x-vox-realize-human-id": customer.registration.human_id, "x-vox-realize-timestamp": issued_at,
      "x-vox-realize-signature": signRealizeClientRequest({method, path, principal_id: customer.registration.human_id, issued_at, ...(body === undefined ? {} : {body})}, parseSecretKey(customer.key_material.identitySecretKey))}});
  }
  const accepted = await signed(`${base}/accept-quote`, {quote_id: quote.quote_id, canonical_quote_hash: quote.canonical_quote_hash, payer_wallet: payer, rights_reviewed: true});
  expect(accepted.statusCode, accepted.body).toBe(201);

  vi.useFakeTimers({toFake: ["Date"]});
  vi.setSystemTime(Date.parse(quote.expires_at) + 1_000);
  const run = await app.inject({method: "POST", url: "/v1/internal/realize/reconcile", headers: {"x-vox-internal-token": "test-only-internal-token"}, payload: {limit: 10}});
  expect(run.statusCode, run.body).toBe(200);
  const latest = () => store.getRealizeCommission(commissionId);
  expect((await latest())?.commission.state).toBe("EXPIRED");
  const body = {payer_wallet: payer, transaction_signature: "2".repeat(87)};
  const receipts: Array<[EscrowVerification, number]> = [
    [{finalized: false, matched: false}, 409], [{finalized: true, matched: false}, 402],
    [{finalized: true, matched: true, escrow_status: "Refunded"}, 409]
  ];
  for (const [receipt, code] of receipts) {
    verifyFunding.mockResolvedValueOnce(receipt);
    expect((await signed(`${base}/fund`, body)).statusCode).toBe(code);
    expect(await latest()).toMatchObject({commission: {state: "EXPIRED", payment_state: "failed"}});
    expect((await latest())?.funding_signature).toBeUndefined();
  }
  const expired = (await latest())!;
  const readCommission = vi.spyOn(store, "getRealizeCommission");
  for (const changed of [
    {...expired, rights_reviewed_at: quote.expires_at},
    {...expired, escrow_funding: {...expired.escrow_funding!, quote_expires_at: "0"}}
  ]) {
    readCommission.mockResolvedValueOnce(changed);
    const mismatch = await signed(`${base}/fund`, body);
    expect(mismatch.statusCode, mismatch.body).toBe(409);
    expect((await latest())?.commission.state).toBe("EXPIRED");
  }
  verifyFunding.mockResolvedValueOnce({finalized: true, matched: true, escrow_status: "Funded"});
  const recovered = await signed(`${base}/fund`, body);
  expect(recovered.statusCode, recovered.body).toBe(202);
  expect(await latest()).toMatchObject({commission: {state: "MANUAL_REVIEW", payment_state: "captured"},
    payment_intent: {accepted_quote_hash: quote.canonical_quote_hash, status: "captured"}, funding_signature: body.transaction_signature});
  expect((await signed(`${base}/fund`, body)).statusCode).toBe(200);
  expect(verifyFunding).toHaveBeenCalledTimes(4);
  expect(requestFulfillment).not.toHaveBeenCalled();
});
