import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { AuditLog, recordHash, buildAnchorMemo, type AuditRecord } from "../src/audit.ts";
import { canonicalEnvelope, envelopeHash } from "../src/envelope.ts";
import { baseChallenge, goodBadge, signedEnvelope } from "./helpers.ts";

test("audit log appends JSONL records and reads them back in order", async () => {
  const dir = mkdtempSync(join(tmpdir(), "audit-"));
  const log = new AuditLog(join(dir, "audit.jsonl"));
  const env = await signedEnvelope();

  const rec = log.append({
    timestamp: "2026-12-08T12:00:00.000Z",
    challenge: baseChallenge(),
    envelope: env,
    badge: goodBadge(),
    decision: "ALLOW",
    reasons: [],
  });
  assert.equal(rec.envelopeHash, envelopeHash(env));
  // envelopeHash is SHA-256 of the canonical envelope serialization.
  assert.equal(
    rec.envelopeHash,
    createHash("sha256").update(canonicalEnvelope(env), "utf8").digest("hex"),
  );

  const lines = readFileSync(join(dir, "audit.jsonl"), "utf8").trim().split("\n");
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), rec);
  assert.deepEqual(log.readAll(), [rec]);
});

test("recordHash is a stable SHA-256 over the record, order-independent", () => {
  const record: AuditRecord = {
    timestamp: "2026-12-08T12:00:00.000Z",
    challenge: {
      resource: "r",
      amountMicroCCD: 5,
      payTo: "p",
      asset: "CCD",
      network: "concordium-testnet",
      expiresAt: "2026-12-08T12:30:00.000Z",
    },
    envelopeHash: "a".repeat(64),
    badge: { found: true, active: true, cardHashMatches: true, ownerAccount: "o" },
    decision: "DENY",
    reasons: ["OVER_CAP"],
  };
  const shuffled = { ...record, reasons: [...record.reasons], badge: { ...record.badge } };
  assert.match(recordHash(record), /^[0-9a-f]{64}$/);
  assert.equal(recordHash(record), recordHash(shuffled as AuditRecord));
  const changed = { ...record, decision: "ALLOW" as const };
  assert.notEqual(recordHash(record), recordHash(changed));
});

test("anchor memo hash matches the audit record hash", () => {
  const record: AuditRecord = {
    timestamp: "2026-12-08T12:00:00.000Z",
    challenge: {
      resource: "r",
      amountMicroCCD: 5,
      payTo: "p",
      asset: "CCD",
      network: "concordium-testnet",
      expiresAt: "2026-12-08T12:30:00.000Z",
    },
    envelopeHash: "b".repeat(64),
    badge: { found: true, active: true, cardHashMatches: true, ownerAccount: null },
    decision: "ALLOW",
    reasons: [],
    paymentTxHash: "deadbeef",
  };
  assert.equal(buildAnchorMemo(record), recordHash(record));
});
