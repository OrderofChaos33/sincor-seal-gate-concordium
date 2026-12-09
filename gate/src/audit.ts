/**
 * audit.ts — append-only JSONL audit log for gate evaluations.
 *
 * Every evaluation (ALLOW or DENY) appends one JSON line:
 *   { timestamp, challenge summary, envelopeHash, badge result,
 *     decision, reasons, paymentTxHash? }
 *
 * `recordHash` is the SHA-256 of the record's canonical serialization
 * (JSON with recursively sorted keys). `buildAnchorMemo` returns exactly
 * that hash — it is the value the executor puts in the on-chain Concordium
 * memo transfer, so anyone can recompute the hash from the log line and
 * match it against the anchored memo on CCDExplorer.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  envelopeHash,
  type AuthorizationEnvelope,
} from "./envelope.ts";
import type { BadgeResult } from "./badge.ts";

export interface ChallengeSummary {
  resource: string;
  amountMicroCCD: number;
  payTo: string;
  asset: string;
  network: string;
  expiresAt: string;
}

export interface AuditRecord {
  /** ISO-8601 UTC time of the evaluation. */
  timestamp: string;
  challenge: ChallengeSummary;
  /** SHA-256 hex of the canonical envelope (see envelope.ts). */
  envelopeHash: string;
  badge: BadgeResult;
  decision: "ALLOW" | "DENY";
  reasons: string[];
  /** Present only when a payment actually executed after an ALLOW. */
  paymentTxHash?: string;
}

export interface AuditInput {
  timestamp: string;
  challenge: ChallengeSummary;
  envelope: AuthorizationEnvelope;
  badge: BadgeResult;
  decision: "ALLOW" | "DENY";
  reasons: string[];
  paymentTxHash?: string;
}

/** Deterministic JSON: object keys sorted recursively, no whitespace. */
export function canonicalRecordJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalRecordJson).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalRecordJson(v)}`)
    .join(",")}}`;
}

/** SHA-256 hex of the audit record's canonical serialization. */
export function recordHash(record: AuditRecord): string {
  return createHash("sha256").update(canonicalRecordJson(record), "utf8").digest("hex");
}

/**
 * The on-chain memo anchor for a record: the record's SHA-256 hex.
 * By construction `buildAnchorMemo(record) === recordHash(record)`.
 */
export function buildAnchorMemo(record: AuditRecord): string {
  return recordHash(record);
}

/** Append-only JSONL audit log backed by a single file. */
export class AuditLog {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  /** Build the stored record from an evaluation and append it as one line. */
  append(input: AuditInput): AuditRecord {
    const record: AuditRecord = {
      timestamp: input.timestamp,
      challenge: { ...input.challenge },
      envelopeHash: envelopeHash(input.envelope),
      badge: { ...input.badge },
      decision: input.decision,
      reasons: [...input.reasons],
      ...(input.paymentTxHash ? { paymentTxHash: input.paymentTxHash } : {}),
    };
    appendFileSync(this.path, `${JSON.stringify(record)}\n`, "utf8");
    return record;
  }

  /** All records in append order; [] if the log does not exist yet. */
  readAll(): AuditRecord[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as AuditRecord);
  }
}
