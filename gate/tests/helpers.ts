import { Wallet } from "ethers";
import { signEnvelope, type AuthorizationEnvelope, type UnsignedEnvelope } from "../src/envelope.ts";
import type { BadgeResult } from "../src/badge.ts";
import type { PaymentChallenge } from "../src/gate.ts";

// Well-known public Hardhat/Anvil dev account #0. NOT a secret: it is the
// first account of the standard public test mnemonic, used only in tests.
export const TEST_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
export const TEST_APPROVER = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";

export const AGENT_ACCOUNT = "3FhTZDXKPLjAVo681rPgkzwdjkh6vePQCiiao1hKqhdvKuaagy";
export const COUNTERPARTY_ACCOUNT = "4KjNHcwXxbjD3qVgKEM5Ad8hDy7bUoXGvjBkCqF4vN9sR2tXYZ";

export const NOW = new Date("2026-12-08T12:00:00.000Z");

export function baseUnsigned(overrides: Partial<UnsignedEnvelope> = {}): UnsignedEnvelope {
  return {
    version: "1",
    capability: "pay",
    network: "concordium-testnet",
    approver: TEST_APPROVER,
    agent: AGENT_ACCOUNT,
    counterparty: COUNTERPARTY_ACCOUNT,
    asset: "CCD",
    capMicroCCD: 10_000_000, // 10 CCD cap
    nonce: "nonce-0001",
    issuedAt: "2026-12-08T11:00:00.000Z",
    expiry: "2026-12-08T13:00:00.000Z",
    purpose: "data-call",
    ...overrides,
  };
}

export async function signedEnvelope(
  overrides: Partial<UnsignedEnvelope> = {},
): Promise<AuthorizationEnvelope> {
  const wallet = new Wallet(TEST_PRIVATE_KEY);
  return signEnvelope(baseUnsigned(overrides), wallet);
}

export function baseChallenge(overrides: Partial<PaymentChallenge> = {}): PaymentChallenge {
  return {
    resource: "https://example.invalid/data-call",
    amountMicroCCD: 5_000_000, // 5 CCD, under the 10 CCD cap
    payTo: COUNTERPARTY_ACCOUNT,
    asset: "CCD",
    network: "concordium-testnet",
    expiresAt: "2026-12-08T12:30:00.000Z",
    ...overrides,
  };
}

export function goodBadge(overrides: Partial<BadgeResult> = {}): BadgeResult {
  return {
    found: true,
    active: true,
    cardHashMatches: true,
    ownerAccount: AGENT_ACCOUNT,
    ...overrides,
  };
}
