/**
 * envelope.ts — SINCOR authorization envelope (the "SEAL" record).
 *
 * SIGNATURE SCHEME — READ THIS BEFORE CLAIMING ANYTHING ELSE:
 * The envelope signature is an **EIP-191 `personal_sign`** signature
 * (ethers v6 `signMessage` / `verifyMessage`) made by the human approver's
 * Ethereum key. This signature lives on the **SINCOR layer only**.
 * It is NOT EIP-712, and it is NOT a Concordium-native signature.
 * Concordium-side identity comes from the Agent Registry badge and the
 * Concordium account that owns the agent NFT (see badge.ts).
 *
 * Controls: expiry + single-use nonce. There is deliberately **no
 * revocation store** — an envelope is valid until it expires or its nonce
 * is spent, whichever comes first.
 */
import { createHash } from "node:crypto";
import { Wallet, verifyMessage, type Signer } from "ethers";

/**
 * The 13 envelope fields, in canonical order. Canonical serialization is
 * `JSON.stringify` of an object whose keys appear in exactly this order,
 * with no extra whitespace. Numbers are serialized as JSON numbers and all
 * timestamps as ISO-8601 UTC strings, so the same logical envelope always
 * produces the same byte string (and therefore the same signature/hash)
 * regardless of the key order of the input object.
 */
export const ENVELOPE_FIELD_ORDER = [
  "version",
  "capability",
  "network",
  "approver",
  "agent",
  "counterparty",
  "asset",
  "capMicroCCD",
  "nonce",
  "issuedAt",
  "expiry",
  "purpose",
  "signature",
] as const;

export type EnvelopeField = (typeof ENVELOPE_FIELD_ORDER)[number];

/** The envelope without its signature — what the approver actually signs. */
export interface UnsignedEnvelope {
  /** Envelope format version, e.g. "1". */
  version: string;
  /** What the agent is authorized to do, e.g. "pay". */
  capability: string;
  /** Network the authorization is scoped to, e.g. "concordium-testnet". */
  network: string;
  /** Human approver — an Ethereum address (EIP-191 signer, SINCOR layer). */
  approver: string;
  /** Agent — a Concordium account address. */
  agent: string;
  /** Counterparty the agent may pay — a Concordium account address. */
  counterparty: string;
  /** Asset symbol, e.g. "CCD". */
  asset: string;
  /** Maximum spend authorized, in microCCD (1 CCD = 1_000_000 microCCD). */
  capMicroCCD: number;
  /** Single-use nonce; spent permanently on the first ALLOW. */
  nonce: string;
  /** ISO-8601 UTC issuance time. */
  issuedAt: string;
  /** ISO-8601 UTC expiry time; after this the envelope is dead. */
  expiry: string;
  /** Human-readable purpose the approver signed for, e.g. "data-call". */
  purpose: string;
}

export interface AuthorizationEnvelope extends UnsignedEnvelope {
  /** EIP-191 personal_sign signature by `approver` (SINCOR layer). */
  signature: string;
}

function orderFields(
  source: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in source) out[field] = source[field];
  }
  return out;
}

/**
 * Canonical serialization of the full 13-field envelope (signature
 * included), keys in ENVELOPE_FIELD_ORDER. Used for hashing (audit trail).
 */
export function canonicalEnvelope(envelope: AuthorizationEnvelope): string {
  return JSON.stringify(
    orderFields(envelope as unknown as Record<string, unknown>, ENVELOPE_FIELD_ORDER),
  );
}

/**
 * Canonical serialization of the 12 unsigned fields — the exact string the
 * approver signs with EIP-191 personal_sign, and the string verification
 * recovers the signer from.
 */
export function canonicalSigningPayload(
  envelope: UnsignedEnvelope | AuthorizationEnvelope,
): string {
  const fields = ENVELOPE_FIELD_ORDER.filter((f) => f !== "signature");
  return JSON.stringify(
    orderFields(envelope as unknown as Record<string, unknown>, fields),
  );
}

/** SHA-256 hex of the canonical full envelope. */
export function envelopeHash(envelope: AuthorizationEnvelope): string {
  return createHash("sha256").update(canonicalEnvelope(envelope), "utf8").digest("hex");
}

/**
 * Sign an envelope with EIP-191 personal_sign (SINCOR layer).
 * Accepts an ethers Signer/Wallet or a raw private-key hex string.
 */
export async function signEnvelope(
  unsigned: UnsignedEnvelope,
  signer: Signer | string,
): Promise<AuthorizationEnvelope> {
  const wallet = typeof signer === "string" ? new Wallet(signer) : signer;
  const signature = await wallet.signMessage(canonicalSigningPayload(unsigned));
  return { ...unsigned, signature };
}

/**
 * Verify the envelope's EIP-191 signature (SINCOR layer): recover the
 * signer of the canonical signing payload and compare it, case-insensitively,
 * to `approver`. Returns false (never throws) on any malformed input.
 */
export function verifyEnvelopeSignature(envelope: AuthorizationEnvelope): boolean {
  try {
    const recovered = verifyMessage(canonicalSigningPayload(envelope), envelope.signature);
    return recovered.toLowerCase() === envelope.approver.toLowerCase();
  } catch {
    return false;
  }
}
