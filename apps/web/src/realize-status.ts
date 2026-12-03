import type {RealizeSettlementStatus} from "./api.js";

export const heldAllocationExplanation = "Some allocations are held in VOX's treasury and have not been paid to external recipients.";

export function settlementLabel(status: RealizeSettlementStatus | undefined): string {
  if (!status || status === "not_started") return "Not started";
  if (status === "allocated") return "Allocations recorded";
  return status.replaceAll("_", " ");
}
