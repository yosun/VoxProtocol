import {canonicalBytes} from "@vox/protocol";
import type {RightsAgreementRecord} from "./types.js";

function sameEvidence(a: unknown, b: unknown): boolean {
  return Buffer.from(canonicalBytes(a)).equals(Buffer.from(canonicalBytes(b)));
}

/** A signed amendment may replace an old unsigned reservation until its first acceptance. */
export function reserveRightsVersion(record: RightsAgreementRecord, existing?: RightsAgreementRecord, previous?: RightsAgreementRecord): RightsAgreementRecord {
  const {agreement} = record;
  const isAmendment = agreement.version > 1;
  const requiredSignatures = isAmendment ? 1 : 0;
  if (record.status !== "proposed" || agreement.acceptances.length !== requiredSignatures) throw new Error("invalid initial acceptance evidence for rights agreement");
  const proposer = agreement.acceptances[0];
  if (existing) {
    if (existing.terms_hash === record.terms_hash && (!proposer || existing.agreement.acceptances.some((item) => sameEvidence(item, proposer)))) return existing;
    if (!isAmendment || existing.status !== "proposed" || existing.agreement.acceptances.length) throw new Error("rights agreement version conflicts with an existing record");
  }
  if (isAmendment && (previous?.status !== "active" || !proposer || !previous.agreement.modification_policy.proposer_party_ids.includes(proposer.party_id))) {
    throw new Error("amendment requires an authorized proposer and an active preceding version");
  }
  return existing ? {...record, audit_history: [...existing.audit_history, ...record.audit_history]} : record;
}

/** Merge against the version read under the transaction lock, including acceptances committed since the request started. */
export function mergeRightsAcceptances(current: RightsAgreementRecord, incoming: RightsAgreementRecord): RightsAgreementRecord {
  if (incoming.terms_hash !== current.terms_hash || !sameEvidence({...incoming.agreement, acceptances: []}, {...current.agreement, acceptances: []})) throw new Error("rights agreement terms changed during acceptance");
  const byParty = new Map(current.agreement.acceptances.map((item) => [item.party_id, item]));
  for (const item of incoming.agreement.acceptances) {
    const existing = byParty.get(item.party_id);
    if (existing && !sameEvidence(existing, item)) throw new Error("party already accepted different evidence for this version");
    if (item.terms_hash !== current.terms_hash || !current.agreement.required_acceptance_party_ids.includes(item.party_id)) throw new Error("rights acceptance set is invalid");
    byParty.set(item.party_id, item);
  }
  if (byParty.size === current.agreement.acceptances.length) return current;
  if (current.status !== "proposed") throw new Error("rights agreement version is no longer open for acceptance");
  const complete = current.agreement.required_acceptance_party_ids.every((id) => byParty.has(id));
  return {
    ...current,
    agreement: {...current.agreement, acceptances: [...byParty.values()]},
    status: complete ? "active" : "proposed",
    updated_at: incoming.updated_at > current.updated_at ? incoming.updated_at : current.updated_at
  };
}
