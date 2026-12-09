/**
 * demo-dry-run.ts — end-to-end dry run with the MockExecutor.
 * No chain writes, no network: the badge result is stubbed, the executor
 * is the mock. Shows ALLOW -> pay -> anchor, then a replay -> DENY.
 *
 * Usage: npm run demo
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Wallet } from "ethers";
import { signEnvelope } from "../src/envelope.ts";
import { Gate, FileNonceStore, type PaymentChallenge } from "../src/gate.ts";
import { AuditLog, buildAnchorMemo } from "../src/audit.ts";
import { MockExecutor } from "../src/executor.ts";
import type { BadgeResult } from "../src/badge.ts";

// Public Hardhat dev account #0 — demo only, not a secret, holds nothing.
const approver = new Wallet(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
);
const AGENT = "3FhTZDXKPLjAVo681rPgkzwdjkh6vePQCiiao1hKqhdvKuaagy";
const PAY_TO = "4KjNHcwXxbjD3qVgKEM5Ad8hDy7bUoXGvjBkCqF4vN9sR2tXYZ";

const dir = mkdtempSync(join(tmpdir(), "seal-gate-demo-"));
const auditLog = new AuditLog(join(dir, "audit.jsonl"));
const gate = new Gate({
  nonceStore: new FileNonceStore(join(dir, "spent-nonces.json")),
  auditLog,
});
const executor = new MockExecutor();
const badge: BadgeResult = {
  found: true,
  active: true,
  cardHashMatches: true,
  ownerAccount: AGENT,
};

const now = Date.now();
const envelope = await signEnvelope(
  {
    version: "1",
    capability: "pay",
    network: "concordium-testnet",
    approver: approver.address,
    agent: AGENT,
    counterparty: PAY_TO,
    asset: "CCD",
    capMicroCCD: 10_000_000,
    nonce: `demo-${now}`,
    issuedAt: new Date(now).toISOString(),
    expiry: new Date(now + 60 * 60 * 1000).toISOString(),
    purpose: "data-call",
  },
  approver,
);
const challenge: PaymentChallenge = {
  resource: "https://example.invalid/data-call",
  amountMicroCCD: 5_000_000,
  payTo: PAY_TO,
  asset: "CCD",
  network: "concordium-testnet",
  expiresAt: new Date(now + 30 * 60 * 1000).toISOString(),
};

const first = await gate.evaluate(challenge, envelope, badge);
console.log("1st evaluation:", first);
if (first.decision === "ALLOW") {
  const { txHash } = await executor.pay(challenge);
  console.log("mock payment txHash:", txHash);
  const record = auditLog.readAll().at(-1)!;
  const memo = buildAnchorMemo(record);
  const anchor = await executor.anchor(memo);
  console.log("audit anchor memo (record hash):", memo);
  console.log("mock anchor txHash:", anchor.txHash);
}

const replay = await gate.evaluate(challenge, envelope, badge);
console.log("replay evaluation:", replay);
console.log("audit log:", join(dir, "audit.jsonl"));
