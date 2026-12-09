/**
 * run-demo.ts — SINCOR SEAL-Gate live demo on Concordium TESTNET.
 *
 * One continuous story, real chain writes, no mocks:
 *   1. Live badge check for the registered agent (hosted registry service).
 *   2. ALLOW: a valid human-signed envelope pays 5 CCD agent -> counterparty;
 *      the audit record hash is anchored on-chain in a memo transfer.
 *   3. DENY: expired envelope        -> ENVELOPE_EXPIRED (no payment)
 *   4. DENY: 50 CCD vs 10 CCD cap    -> OVER_CAP         (no payment)
 *   5. DENY: replay of the ALLOW envelope -> NONCE_SPENT (no payment)
 *
 * State (single-use nonces + audit log) lives in this folder so the whole
 * run is one story. Each run starts from fresh demo state files; balances
 * and every evaluation are written to demo-output.json.
 *
 * Run:  ../chain/node_modules/.bin/tsx run-demo.ts   (from this folder)
 * Keys: read from ../chain/secrets.local.json (testnet throwaway only).
 */
import { readFileSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

import { Gate, FileNonceStore, type PaymentChallenge } from "../gate/src/gate.ts";
import { signEnvelope, envelopeHash, type UnsignedEnvelope } from "../gate/src/envelope.ts";
import { checkBadge } from "../gate/src/badge.ts";
import { AuditLog, buildAnchorMemo } from "../gate/src/audit.ts";
import type { Executor } from "../gate/src/executor.ts";
import { transferCCD, getBalance, waitForFinalized, loadSecrets } from "../chain/src/chain.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const TOKEN_ID = 2055;
const TOKEN_ADDRESS = "JyP9U26YcxjbDeZKgUr8Z";
const CARD_URL =
  "https://raw.githubusercontent.com/OrderofChaos33/SINCOR2/concordium-seal-gate/agent-card.json";
const CCDSCAN = "https://testnet.ccdscan.io/transaction/";
const CCDEXPLORER = "https://ccdexplorer.io/testnet/transaction/";

const secrets = loadSecrets();
const AGENT = secrets.accounts.agent.address;
const COUNTERPARTY = secrets.accounts.counterparty.address;
const approverKey = (secrets as unknown as { demoApprover: { privateKey: string; address: string } })
  .demoApprover;

// --- Real executor: CCD transfers via Builder A's chain module ---
class ConcordiumExecutor implements Executor {
  async pay(challenge: PaymentChallenge): Promise<{ txHash: string }> {
    const txHash = await transferCCD({
      from: "agent",
      to: challenge.payTo,
      amountMicroCCD: BigInt(challenge.amountMicroCCD),
    });
    await waitForFinalized(txHash);
    return { txHash };
  }
  async anchor(memoHex: string): Promise<{ txHash: string }> {
    // 0.01 CCD memo transfer agent -> counterparty carrying the audit hash.
    const txHash = await transferCCD({
      from: "agent",
      to: COUNTERPARTY,
      amountMicroCCD: 10_000n,
      memo: memoHex,
    });
    await waitForFinalized(txHash);
    return { txHash };
  }
}

// --- Fresh demo state (one continuous story per run) ---
const noncePath = join(HERE, "spent-nonces.json");
const auditPath = join(HERE, "audit.jsonl");
for (const p of [noncePath, auditPath]) if (existsSync(p)) unlinkSync(p);

const auditLog = new AuditLog(auditPath);
const gate = new Gate({ nonceStore: new FileNonceStore(noncePath), auditLog });
const executor = new ConcordiumExecutor();

const now = Date.now();
const iso = (ms: number) => new Date(ms).toISOString();
const freshNonce = () => `seal-gate-demo-${randomBytes(8).toString("hex")}`;

function baseEnvelope(overrides: Partial<UnsignedEnvelope>): UnsignedEnvelope {
  return {
    version: "1",
    capability: "pay",
    network: "concordium-testnet",
    approver: approverKey.address,
    agent: AGENT,
    counterparty: COUNTERPARTY,
    asset: "CCD",
    capMicroCCD: 10_000_000, // 10 CCD cap
    nonce: freshNonce(),
    issuedAt: iso(now),
    expiry: iso(now + 60 * 60 * 1000),
    purpose: "data-call payment",
    ...overrides,
  };
}

const challenge: PaymentChallenge = {
  resource: "market-data-call",
  amountMicroCCD: 5_000_000, // 5 CCD
  payTo: COUNTERPARTY,
  asset: "CCD",
  network: "concordium-testnet",
  expiresAt: iso(now + 60 * 60 * 1000),
};

const out: Record<string, unknown> = {
  demo: "SINCOR SEAL-Gate live demo (Concordium testnet)",
  startedAt: iso(now),
  tokenId: TOKEN_ID,
  tokenAddress: TOKEN_ADDRESS,
  agentAccount: AGENT,
  counterpartyAccount: COUNTERPARTY,
  approver: approverKey.address,
  cardUrl: CARD_URL,
};

// Balances before
const balBefore = { agent: await getBalance(AGENT), counterparty: await getBalance(COUNTERPARTY) };
out.balancesBefore = balBefore;
console.log("balances before:", balBefore);

// --- Badge: live check against the hosted registry service ---
const badge = await checkBadge(TOKEN_ADDRESS, { network: "testnet" });
const badgeRawRes = await fetch(
  `https://agent-registry-mcp.concordium.com/v1/check-badge/${TOKEN_ADDRESS}?network=testnet`,
);
const badgeRaw = await badgeRawRes.json().catch(() => null);
out.badge = badge;
out.badgeRaw = badgeRaw;
console.log("live badge:", badge);

// --- ALLOW run ---
const envelope = await signEnvelope(baseEnvelope({}), approverKey.privateKey);
const allowResult = await gate.evaluate(challenge, envelope, badge);
console.log("ALLOW evaluation:", allowResult);
const allowEntry: Record<string, unknown> = {
  decision: allowResult.decision,
  reasons: allowResult.reasons,
  envelopeHash: envelopeHash(envelope),
  nonce: envelope.nonce,
};
if (allowResult.decision === "ALLOW") {
  const pay = await executor.pay(challenge);
  allowEntry.paymentTxHash = pay.txHash;
  allowEntry.paymentTxCcdScan = CCDSCAN + pay.txHash;
  allowEntry.paymentTxCcdExplorer = CCDEXPLORER + pay.txHash;
  console.log("payment tx:", pay.txHash);
  const record = auditLog.readAll().at(-1)!;
  const memo = buildAnchorMemo(record);
  const anchor = await executor.anchor(memo);
  allowEntry.auditRecordHash = memo;
  allowEntry.anchorTxHash = anchor.txHash;
  allowEntry.anchorTxCcdScan = CCDSCAN + anchor.txHash;
  allowEntry.anchorTxCcdExplorer = CCDEXPLORER + anchor.txHash;
  console.log("anchor tx:", anchor.txHash);
} else {
  allowEntry.blocked =
    "Primary evaluation did not ALLOW, so no payment or anchor was executed. See reasons (the live badge check above is the usual cause: the Agent Card must be hosted at cardUrl for its hash to match the on-chain anchor).";
}
out.allowRun = allowEntry;

// --- DENY 1: expired envelope ---
const expiredEnvelope = await signEnvelope(
  baseEnvelope({ issuedAt: iso(now - 2 * 60 * 60 * 1000), expiry: iso(now - 60 * 60 * 1000) }),
  approverKey.privateKey,
);
const deny1 = await gate.evaluate(challenge, expiredEnvelope, badge);
console.log("DENY 1 (expired):", deny1);
out.denyExpired = { decision: deny1.decision, reasons: deny1.reasons, envelopeHash: envelopeHash(expiredEnvelope) };

// --- DENY 2: over cap (50 CCD challenge vs 10 CCD cap) ---
const overCapChallenge: PaymentChallenge = { ...challenge, amountMicroCCD: 50_000_000 };
const capEnvelope = await signEnvelope(baseEnvelope({}), approverKey.privateKey);
const deny2 = await gate.evaluate(overCapChallenge, capEnvelope, badge);
console.log("DENY 2 (over cap):", deny2);
out.denyOverCap = { decision: deny2.decision, reasons: deny2.reasons, envelopeHash: envelopeHash(capEnvelope) };

// --- DENY 3: replay the exact ALLOW envelope ---
const deny3 = await gate.evaluate(challenge, envelope, badge);
console.log("DENY 3 (replay):", deny3);
out.denyReplay = { decision: deny3.decision, reasons: deny3.reasons, envelopeHash: envelopeHash(envelope) };

// Balances after
const balAfter = { agent: await getBalance(AGENT), counterparty: await getBalance(COUNTERPARTY) };
out.balancesAfter = balAfter;
out.auditLogFile = "audit.jsonl";
out.spentNoncesFile = "spent-nonces.json";
out.finishedAt = iso(Date.now());
console.log("balances after:", balAfter);

writeFileSync(join(HERE, "demo-output.json"), `${JSON.stringify(out, null, 2)}\n`, "utf8");
console.log("wrote demo-output.json");
