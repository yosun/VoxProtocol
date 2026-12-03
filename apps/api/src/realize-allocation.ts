import type {RealizeQuoteV1} from "@vox/protocol";
import type {RealizeSettlementResponseV1} from "./realize-engine.js";
import type {RealizeCommissionRecord} from "./types.js";

/** Acknowledges treasury liabilities only after every external payout has finalized. */
export function isFullyAllocated(record: RealizeCommissionRecord, quote: RealizeQuoteV1, response: RealizeSettlementResponseV1): boolean {
  const funding = record.direct_funding;
  if (!funding || funding.mode !== "direct" || funding.custody_model !== "backend_managed" ||
      funding.network_id !== "solana:mainnet-beta" || quote.network_id !== funding.network_id ||
      funding.usdc_mint !== quote.usdc_mint || funding.quote_id !== quote.quote_id ||
      funding.commission_id !== quote.commission_id || funding.accepted_quote_hash !== quote.canonical_quote_hash ||
      record.commission.accepted_quote_hash !== quote.canonical_quote_hash ||
      funding.amount_usdc_atomic !== quote.total_amount_usdc_atomic || !funding.destination_owner ||
      !record.funding_signature || !record.funding_verified_at || record.resolution_outcome !== "fulfilled" ||
      record.commission.state !== "COMPLETED" || record.commission.payment_state !== "captured" ||
      record.fulfillment_result?.status !== "completed" || !record.provenance_record_id ||
      response.settlement_id !== record.settlement_instruction?.settlement_id ||
      !["processing", "partial"].includes(response.status) || response.failed_payout_ids.length !== 0 ||
      response.held_amount_usdc_atomic === undefined || response.settled_amount_usdc_atomic === undefined) return false;

  const treasuryDestination = `${funding.network_id}:${funding.destination_owner}`;
  const held = quote.payout_recipients.filter((payout) => payout.destination === treasuryDestination);
  const external = quote.payout_recipients.filter((payout) => payout.destination !== treasuryDestination);
  const settledIds = new Set(response.settled_payout_ids);
  const quoteIds = new Set(quote.payout_recipients.map((payout) => payout.payout_id));
  if (quoteIds.size !== quote.payout_recipients.length || held.length === 0 ||
      settledIds.size !== response.settled_payout_ids.length || settledIds.size !== external.length ||
      external.some((payout) => !payout.destination || !settledIds.has(payout.payout_id)) ||
      held.some((payout) => settledIds.has(payout.payout_id)) ||
      (external.length > 0 && response.transaction_signatures.length === 0)) return false;

  const sum = (payouts: typeof quote.payout_recipients) => payouts.reduce((total, payout) => total + BigInt(payout.amount_usdc_atomic), 0n);
  const heldAmount = sum(held);
  const settledAmount = sum(external);
  return heldAmount > 0n && heldAmount.toString() === response.held_amount_usdc_atomic &&
    settledAmount.toString() === response.settled_amount_usdc_atomic &&
    heldAmount + settledAmount === BigInt(quote.total_amount_usdc_atomic);
}

/** Completed allocation is not work unless another delivery obligation remains. */
export function needsRealizeReconciliation(record: RealizeCommissionRecord): boolean {
  if (record.commission.state === "SETTLED") {
    return Boolean(record.nft_publication_consent && record.provenance_record_id && record.fulfillment_result?.status === "completed" &&
      (!record.nft_media_ids || record.nft_media_ids.length !== record.fulfillment_result.outputs.length));
  }
  if (record.commission.state !== "COMPLETED" || record.settlement_status !== "allocated") return true;
  if (!record.provenance_record_id || record.fulfillment_result?.status !== "completed") return true;
  if (record.nft_publication_consent && record.fulfillment_result?.status === "completed" &&
      (!record.nft_media_ids || record.nft_media_ids.length !== record.fulfillment_result.outputs.length)) return true;
  return false;
}
