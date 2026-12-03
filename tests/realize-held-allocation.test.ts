import {describe, expect, it} from "vitest";
import type {RealizeQuoteV1} from "@vox/protocol";
import type {RealizeCommissionRecord} from "../apps/api/src/types.js";
import type {RealizeSettlementResponseV1} from "../apps/api/src/realize-engine.js";
import {isFullyAllocated, needsRealizeReconciliation} from "../apps/api/src/realize-allocation.js";

const network = "solana:mainnet-beta";
const treasury = `${network}:treasury`;
function fixture() {
  const quote = {network_id: network, usdc_mint: "mint", quote_id: "quote", commission_id: "commission", canonical_quote_hash: "hash", total_amount_usdc_atomic: "1000000", payout_recipients: [
    {payout_id: "provider", destination: treasury, amount_usdc_atomic: "250000"},
    {payout_id: "owner", destination: treasury, amount_usdc_atomic: "700000"},
    {payout_id: "platform", destination: treasury, amount_usdc_atomic: "50000"}
  ]} as unknown as RealizeQuoteV1;
  const record = {commission: {state: "COMPLETED", payment_state: "captured", accepted_quote_hash: "hash"}, direct_funding: {mode: "direct", custody_model: "backend_managed", network_id: network, usdc_mint: "mint", quote_id: "quote", commission_id: "commission", accepted_quote_hash: "hash", amount_usdc_atomic: "1000000", destination_owner: "treasury"}, funding_signature: "signature", funding_verified_at: "verified", resolution_outcome: "fulfilled", fulfillment_result: {status: "completed", outputs: [{}]}, provenance_record_id: "provenance", settlement_instruction: {settlement_id: "settlement"}} as unknown as RealizeCommissionRecord;
  const response: RealizeSettlementResponseV1 = {settlement_id: "settlement", status: "processing", settled_amount_usdc_atomic: "0", held_amount_usdc_atomic: "1000000", settled_payout_ids: [], failed_payout_ids: [], transaction_signatures: [], updated_at: "2026-01-01T00:00:00.000Z"};
  return {quote, record, response};
}

describe("treasury-held allocation accounting", () => {
  it("acknowledges all-held liabilities without claiming an external payout", () => {
    const {quote, record, response} = fixture();
    expect(isFullyAllocated(record, quote, response)).toBe(true);
    expect(response.settled_amount_usdc_atomic).toBe("0");
    expect(response.settled_payout_ids).toEqual([]);
    expect(record.commission.payment_state).toBe("captured");
  });

  it("accepts mixed held and finalized external allocations only with payout evidence", () => {
    const {quote, record, response} = fixture();
    quote.payout_recipients[1]!.destination = `${network}:external`;
    Object.assign(response, {status: "partial", held_amount_usdc_atomic: "300000", settled_amount_usdc_atomic: "700000", settled_payout_ids: ["owner"], transaction_signatures: ["external-transaction"]});
    expect(isFullyAllocated(record, quote, response)).toBe(true);
    response.transaction_signatures = [];
    expect(isFullyAllocated(record, quote, response)).toBe(false);
  });

  it("fails closed on incomplete, failed, conflicting, or unbound evidence", () => {
    const corruptions: Array<(fixture: ReturnType<typeof fixture>) => void> = [
      ({response}) => { response.held_amount_usdc_atomic = "999999"; },
      ({response}) => { response.settled_amount_usdc_atomic = "1"; },
      ({response}) => { response.settled_payout_ids = ["owner"]; },
      ({response}) => { response.failed_payout_ids = ["owner"]; },
      ({response}) => { response.settlement_id = "other"; },
      ({response}) => { response.status = "accepted"; },
      ({record}) => { record.funding_verified_at = undefined; },
      ({record}) => { record.direct_funding!.destination_owner = "other"; },
      ({record}) => { record.direct_funding!.accepted_quote_hash = "other"; },
      ({record}) => { record.resolution_outcome = "manual_review"; },
      ({quote}) => { quote.payout_recipients[0]!.payout_id = "owner"; },
      ({quote}) => { quote.total_amount_usdc_atomic = "999999"; }
    ];
    for (const corrupt of corruptions) {
      const sample = fixture();
      corrupt(sample);
      expect(isFullyAllocated(sample.record, sample.quote, sample.response)).toBe(false);
    }
  });

  it("keeps incomplete provenance or opted-in NFT work in reconciliation", () => {
    const {record} = fixture();
    record.settlement_status = "allocated";
    expect(needsRealizeReconciliation(record)).toBe(false);
    record.provenance_record_id = undefined;
    expect(needsRealizeReconciliation(record)).toBe(true);
    record.provenance_record_id = "provenance";
    record.nft_publication_consent = true;
    expect(needsRealizeReconciliation(record)).toBe(true);
    record.nft_media_ids = ["media"];
    expect(needsRealizeReconciliation(record)).toBe(false);
  });

  it("keeps settled jobs with optional NFT publication outstanding in the queue", () => {
    const {record} = fixture();
    record.commission.state = "SETTLED";
    expect(needsRealizeReconciliation(record)).toBe(false);
    record.nft_publication_consent = true;
    expect(needsRealizeReconciliation(record)).toBe(true);
    record.nft_media_ids = ["media"];
    expect(needsRealizeReconciliation(record)).toBe(false);
  });
});
