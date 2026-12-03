import type {NftMintRecord} from "./types.js";

/** Newly prepared bytes cannot be broadcast until the nonce and the bytes commit together. */
export function reservesMintNonce(current: NftMintRecord, next: NftMintRecord): boolean {
  return next.state === "signed" && next.nonce !== undefined && !!next.signer_address &&
    !!next.signed_transaction && next.transaction_id !== current.transaction_id;
}

export function conflictsWithMintNonce(existing: NftMintRecord, next: NftMintRecord): boolean {
  if (existing.chain !== next.chain || existing.nonce !== next.nonce || !existing.signed_transaction) return false;
  // Until a pre-upgrade transaction is resolved its unknown signer cannot be ruled out.
  return existing.signer_address ? existing.signer_address === next.signer_address : existing.state !== "finalized";
}
