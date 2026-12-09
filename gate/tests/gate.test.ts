import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Gate, FileNonceStore, InMemoryNonceStore } from "../src/gate.ts";
import { AuditLog } from "../src/audit.ts";
import { baseChallenge, goodBadge, signedEnvelope, NOW } from "./helpers.ts";

function makeGate(extra: { auditLog?: AuditLog } = {}) {
  return new Gate({
    nonceStore: new InMemoryNonceStore(),
    now: () => NOW,
    ...extra,
  });
}

test("ALLOW happy path: valid envelope + good badge + fresh nonce", async () => {
  const gate = makeGate();
  const result = await gate.evaluate(baseChallenge(), await signedEnvelope(), goodBadge());
  assert.equal(result.decision, "ALLOW");
  assert.deepEqual(result.reasons, []);
});

test("DENY BADGE_NOT_FOUND", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge(),
    await signedEnvelope(),
    goodBadge({ found: false, ownerAccount: null }),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("BADGE_NOT_FOUND"));
});

test("DENY BADGE_INACTIVE", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge(),
    await signedEnvelope(),
    goodBadge({ active: false }),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("BADGE_INACTIVE"));
});

test("DENY CARD_HASH_MISMATCH", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge(),
    await signedEnvelope(),
    goodBadge({ cardHashMatches: false }),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("CARD_HASH_MISMATCH"));
});

test("DENY BAD_SIGNATURE when a signed field is tampered with", async () => {
  const gate = makeGate();
  const env = await signedEnvelope();
  const tampered = { ...env, purpose: "something-else" };
  const r = await gate.evaluate(baseChallenge(), tampered, goodBadge());
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("BAD_SIGNATURE"));
});

test("DENY ENVELOPE_EXPIRED", async () => {
  const gate = makeGate();
  const env = await signedEnvelope({ expiry: "2026-12-08T11:59:00.000Z" });
  const r = await gate.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("ENVELOPE_EXPIRED"));
});

test("DENY CHALLENGE_EXPIRED", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge({ expiresAt: "2026-12-08T11:59:00.000Z" }),
    await signedEnvelope(),
    goodBadge(),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("CHALLENGE_EXPIRED"));
});

test("DENY OVER_CAP when challenge amount exceeds the envelope cap", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge({ amountMicroCCD: 10_000_001 }),
    await signedEnvelope(),
    goodBadge(),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("OVER_CAP"));
});

test("amount exactly at the cap is allowed (cap is inclusive)", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge({ amountMicroCCD: 10_000_000 }),
    await signedEnvelope(),
    goodBadge(),
  );
  assert.equal(r.decision, "ALLOW");
});

test("DENY AMOUNT_MISMATCH when the asset differs or amount is not positive", async () => {
  const gate = makeGate();
  const r1 = await gate.evaluate(
    baseChallenge({ asset: "USD" as never }),
    await signedEnvelope({ nonce: "nonce-asset" }),
    goodBadge(),
  );
  assert.ok(r1.reasons.includes("AMOUNT_MISMATCH"));

  const r2 = await gate.evaluate(
    baseChallenge({ amountMicroCCD: 0 }),
    await signedEnvelope({ nonce: "nonce-zero" }),
    goodBadge(),
  );
  assert.ok(r2.reasons.includes("AMOUNT_MISMATCH"));
});

test("DENY COUNTERPARTY_MISMATCH when payTo differs from the envelope counterparty", async () => {
  const gate = makeGate();
  const r = await gate.evaluate(
    baseChallenge({ payTo: "3SomeOtherAccount111111111111111111111111111111" }),
    await signedEnvelope(),
    goodBadge(),
  );
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("COUNTERPARTY_MISMATCH"));
});

test("DENY NETWORK_MISMATCH when envelope and challenge networks differ", async () => {
  const gate = makeGate();
  const env = await signedEnvelope({ network: "concordium-mainnet" });
  const r = await gate.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(r.decision, "DENY");
  assert.ok(r.reasons.includes("NETWORK_MISMATCH"));
});

test("nonce replay: second use of the same envelope is NONCE_SPENT", async () => {
  const gate = makeGate();
  const env = await signedEnvelope();
  const first = await gate.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(first.decision, "ALLOW");
  const second = await gate.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(second.decision, "DENY");
  assert.ok(second.reasons.includes("NONCE_SPENT"));
});

test("a denied evaluation does not burn the nonce", async () => {
  const gate = makeGate();
  const env = await signedEnvelope();
  const denied = await gate.evaluate(
    baseChallenge({ amountMicroCCD: 99_000_000 }),
    env,
    goodBadge(),
  );
  assert.equal(denied.decision, "DENY");
  const retried = await gate.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(retried.decision, "ALLOW");
});

test("FileNonceStore persists spent nonces across instances (append-only JSON file)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gate-nonces-"));
  const path = join(dir, "spent-nonces.json");
  const gate1 = new Gate({ nonceStore: new FileNonceStore(path), now: () => NOW });
  const env = await signedEnvelope();
  assert.equal((await gate1.evaluate(baseChallenge(), env, goodBadge())).decision, "ALLOW");

  assert.ok(existsSync(path));
  const onDisk = JSON.parse(readFileSync(path, "utf8"));
  assert.ok(Array.isArray(onDisk));
  assert.equal(onDisk.length, 1);
  assert.equal(onDisk[0].nonce, env.nonce);

  const gate2 = new Gate({ nonceStore: new FileNonceStore(path), now: () => NOW });
  const replay = await gate2.evaluate(baseChallenge(), env, goodBadge());
  assert.equal(replay.decision, "DENY");
  assert.ok(replay.reasons.includes("NONCE_SPENT"));
});

test("gate writes an audit record on ALLOW and on DENY", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gate-audit-"));
  const auditLog = new AuditLog(join(dir, "audit.jsonl"));
  const gate = makeGate({ auditLog });

  await gate.evaluate(baseChallenge(), await signedEnvelope(), goodBadge());
  await gate.evaluate(
    baseChallenge(),
    await signedEnvelope({ nonce: "nonce-deny", expiry: "2026-12-08T11:00:00.000Z" }),
    goodBadge(),
  );

  const records = auditLog.readAll();
  assert.equal(records.length, 2);
  assert.equal(records[0].decision, "ALLOW");
  assert.equal(records[1].decision, "DENY");
  assert.ok(records[1].reasons.includes("ENVELOPE_EXPIRED"));
  assert.match(records[0].envelopeHash, /^[0-9a-f]{64}$/);
});
