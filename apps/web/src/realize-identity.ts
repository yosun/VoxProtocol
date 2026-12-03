import {bytesToBase64Url, humanIdFromPublicKey, humanRegistrationPayload, realizeClientRequestSigningPayload} from "@vox/protocol";
import type {HumanRegistrationV1} from "@vox/protocol";
import {api} from "./api.js";
import {getHumanAccountIdentity} from "./human-account.js";

const DB_NAME = "vox-realize-private-identity";
const STORE_NAME = "identity";
const IDENTITY_KEY = "commissioner";

export interface RealizeIdentity {
  humanId: string;
  publicKey: string;
  privateKey: CryptoKey;
  registration: HumanRegistrationV1;
}

export interface RealizeRequestHeaders {
  "x-vox-realize-human-id": string;
  "x-vox-realize-timestamp": string;
  "x-vox-realize-signature": string;
  [header: string]: string;
}

function openIdentityDatabase(): Promise<IDBDatabase> {
  if (!("indexedDB" in window) || !window.crypto?.subtle) return Promise.reject(new Error("Private VOX checkout identity storage is unavailable in this browser."));
  return new Promise((resolve, reject) => {
    const opening = indexedDB.open(DB_NAME, 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore(STORE_NAME);
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error("Could not open private checkout identity storage."));
    opening.onblocked = () => reject(new Error("Private checkout identity storage is busy in another tab. Close the other checkout and retry."));
  });
}

async function readIdentity(): Promise<RealizeIdentity | undefined> {
  const database = await openIdentityDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const request = database.transaction(STORE_NAME, "readonly").objectStore(STORE_NAME).get(IDENTITY_KEY);
      request.onsuccess = () => resolve(request.result as RealizeIdentity | undefined);
      request.onerror = () => reject(request.error ?? new Error("Could not read the private checkout identity."));
    });
  } finally { database.close(); }
}

export async function getStoredRealizeIdentity(): Promise<RealizeIdentity | undefined> {
  return readIdentity();
}

async function saveGuestIdentity(identity: RealizeIdentity): Promise<RealizeIdentity> {
  const database = await openIdentityDatabase();
  try {
    return await new Promise<RealizeIdentity>((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite");
      const store = transaction.objectStore(STORE_NAME);
      const previous = store.get(IDENTITY_KEY);
      let saved = identity;
      previous.onsuccess = () => {
        const existing = previous.result as RealizeIdentity | undefined;
        if (existing) saved = existing;
        else store.add(identity, IDENTITY_KEY);
      };
      transaction.oncomplete = () => resolve(saved);
      transaction.onerror = () => reject(transaction.error ?? new Error("Could not save the private checkout identity."));
      transaction.onabort = () => reject(transaction.error ?? new Error("Saving the private checkout identity was interrupted."));
    });
  } finally { database.close(); }
}

async function registerIdentity(identity: RealizeIdentity): Promise<void> {
  await api.registerHuman(identity.registration);
}

async function createIdentity(): Promise<RealizeIdentity> {
  const pair = await crypto.subtle.generateKey({name: "Ed25519"}, true, ["sign", "verify"]);
  const publicBytes = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const privateBytes = new Uint8Array(await crypto.subtle.exportKey("pkcs8", pair.privateKey));
  let privateKey: CryptoKey;
  try {
    privateKey = await crypto.subtle.importKey("pkcs8", privateBytes, {name: "Ed25519"}, false, ["sign"]);
  } finally {
    privateBytes.fill(0);
  }
  const publicKey = bytesToBase64Url(publicBytes);
  const humanId = humanIdFromPublicKey(publicBytes);
  const registrationBase = {
    protocol: "vox/1" as const,
    human_id: humanId,
    display_name: "Private commissioner",
    handle: `@private-${publicKey.slice(0, 10)}`,
    description: "Private Realize identity. Not linked to a Solana wallet.",
    identity_public_key: publicKey
  };
  const signature = await crypto.subtle.sign({name: "Ed25519"}, privateKey, humanRegistrationPayload(registrationBase));
  const identity: RealizeIdentity = {
    humanId,
    publicKey,
    privateKey,
    registration: {...registrationBase, root_signature: bytesToBase64Url(new Uint8Array(signature))}
  };
  return saveGuestIdentity(identity);
}

let guestPromise: Promise<RealizeIdentity> | undefined;

export async function getRealizeIdentity(): Promise<RealizeIdentity> {
  const account = await getHumanAccountIdentity();
  if (account) {
    await registerIdentity(account);
    return account;
  }
  guestPromise ??= (async () => {
    const guest = await readIdentity() ?? await createIdentity();
    await registerIdentity(guest);
    return guest;
  })().catch((error: unknown) => {
    guestPromise = undefined;
    throw error;
  });
  return guestPromise;
}

export async function getCheckoutRecoveryIdentity(humanId?: string): Promise<RealizeIdentity> {
  const account = await getHumanAccountIdentity();
  const stored = await readIdentity();
  // Older orders lack a recorded principal and used the stored checkout key first.
  const identity = humanId ? [account, stored].find((candidate) => candidate?.humanId === humanId) : stored ?? account;
  if (!identity) throw new Error("Restore the VOX account that created this order or reopen it in its original browser.");
  await registerIdentity(identity);
  return identity;
}

export async function signRealizeRequest(identity: RealizeIdentity, method: "GET" | "POST", path: string, body?: unknown): Promise<RealizeRequestHeaders> {
  const issuedAt = new Date().toISOString();
  const payload = realizeClientRequestSigningPayload({method, path, principal_id: identity.humanId, issued_at: issuedAt, ...(body === undefined ? {} : {body})});
  const signature = await crypto.subtle.sign({name: "Ed25519"}, identity.privateKey, payload);
  return {
    "x-vox-realize-human-id": identity.humanId,
    "x-vox-realize-timestamp": issuedAt,
    "x-vox-realize-signature": bytesToBase64Url(new Uint8Array(signature))
  };
}
