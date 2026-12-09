/**
 * gate.ts — the authorization gate.
 *
 * evaluate(challenge, envelope, badge) answers one question: may the agent
 * pay this challenge under this envelope, right now? Every applicable
 * check runs and every failing check contributes a reason code; the
 * decision is ALLOW only when the reasons list is empty.
 *
 * Controls (stated honestly): envelope expiry, challenge expiry, and a
 * single-use nonce. There is **no revocation store** — expiry + single-use
 * are the controls. A nonce is spent only on ALLOW (a denied evaluation
 * does not burn it, so a corrected challenge can still use a valid
 * envelope — but an envelope that has paid once can never pay again).
 *
 * The gate itself never moves money and never writes to any chain; on
 * ALLOW the caller hands the challenge to an Executor (see executor.ts).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  verifyEnvelopeSignature,
  type AuthorizationEnvelope,
} from "./envelope.ts";
import type { BadgeResult } from "./badge.ts";
import { AuditLog } from "./audit.ts";

export interface PaymentChallenge {
  resource: string;
  amountMicroCCD: number;
  payTo: string;
  asset: "CCD";
  network: "concordium-testnet";
  expiresAt: string;
}

export type Decision = "ALLOW" | "DENY";

export type DenyReason =
  | "BADGE_NOT_FOUND"
  | "BADGE_INACTIVE"
  | "CARD_HASH_MISMATCH"
  | "BAD_SIGNATURE"
  | "ENVELOPE_EXPIRED"
  | "CHALLENGE_EXPIRED"
  | "NONCE_SPENT"
  | "OVER_CAP"
  | "AMOUNT_MISMATCH"
  | "COUNTERPARTY_MISMATCH"
  | "NETWORK_MISMATCH";

/** Every deny reason code the gate can emit, in check order. */
export const DENY_REASONS: readonly DenyReason[] = [
  "BADGE_NOT_FOUND",
  "BADGE_INACTIVE",
  "CARD_HASH_MISMATCH",
  "BAD_SIGNATURE",
  "ENVELOPE_EXPIRED",
  "CHALLENGE_EXPIRED",
  "NONCE_SPENT",
  "OVER_CAP",
  "AMOUNT_MISMATCH",
  "COUNTERPARTY_MISMATCH",
  "NETWORK_MISMATCH",
] as const;

export interface GateResult {
  decision: Decision;
  reasons: DenyReason[];
}

/** Single-use nonce store. Implementations must never un-spend a nonce. */
export interface NonceStore {
  has(nonce: string): boolean;
  /** Record a nonce as spent. Append-only: entries are never removed. */
  spend(nonce: string, meta?: { envelopeHash?: string; spentAt?: string }): void;
}

/** Volatile nonce store for tests and short-lived demos. */
export class InMemoryNonceStore implements NonceStore {
  private readonly spent = new Set<string>();

  has(nonce: string): boolean {
    return this.spent.has(nonce);
  }

  spend(nonce: string): void {
    this.spent.add(nonce);
  }
}

interface SpentNonceEntry {
  nonce: string;
  envelopeHash?: string;
  spentAt?: string;
}

/**
 * Append-only spent-nonce store backed by a JSON file (an array of
 * entries). The file path is injectable. Entries are only ever added —
 * there is no delete or reset path, by design.
 */
export class FileNonceStore implements NonceStore {
  readonly path: string;

  constructor(path: string) {
    this.path = path;
  }

  private readEntries(): SpentNonceEntry[] {
    if (!existsSync(this.path)) return [];
    const text = readFileSync(this.path, "utf8").trim();
    if (!text) return [];
    const parsed = JSON.parse(text) as SpentNonceEntry[];
    return Array.isArray(parsed) ? parsed : [];
  }

  has(nonce: string): boolean {
    return this.readEntries().some((e) => e.nonce === nonce);
  }

  spend(nonce: string, meta: { envelopeHash?: string; spentAt?: string } = {}): void {
    if (this.has(nonce)) return;
    const entries = this.readEntries();
    entries.push({ nonce, ...meta });
    writeFileSync(this.path, `${JSON.stringify(entries, null, 2)}\n`, "utf8");
  }
}

export interface GateDeps {
  nonceStore: NonceStore;
  /** Optional audit log; when provided, EVERY evaluation is recorded. */
  auditLog?: AuditLog;
  /** Clock injection for tests; defaults to the real clock. */
  now?: () => Date;
}

export class Gate {
  private readonly nonceStore: NonceStore;
  private readonly auditLog?: AuditLog;
  private readonly now: () => Date;

  constructor(deps: GateDeps) {
    this.nonceStore = deps.nonceStore;
    this.auditLog = deps.auditLog;
    this.now = deps.now ?? (() => new Date());
  }

  async evaluate(
    challenge: PaymentChallenge,
    envelope: AuthorizationEnvelope,
    badge: BadgeResult,
  ): Promise<GateResult> {
    const reasons: DenyReason[] = [];
    const nowMs = this.now().getTime();

    // --- Badge (Concordium registry identity) ---
    if (!badge.found) reasons.push("BADGE_NOT_FOUND");
    else {
      if (!badge.active) reasons.push("BADGE_INACTIVE");
      if (!badge.cardHashMatches) reasons.push("CARD_HASH_MISMATCH");
    }

    // --- Envelope signature (EIP-191, SINCOR layer — see envelope.ts) ---
    if (!verifyEnvelopeSignature(envelope)) reasons.push("BAD_SIGNATURE");

    // --- Expiry ---
    if (!(Date.parse(envelope.expiry) > nowMs)) reasons.push("ENVELOPE_EXPIRED");
    if (!(Date.parse(challenge.expiresAt) > nowMs)) reasons.push("CHALLENGE_EXPIRED");

    // --- Network ---
    if (envelope.network !== challenge.network) reasons.push("NETWORK_MISMATCH");

    // --- Amount ---
    const amountOk =
      Number.isSafeInteger(challenge.amountMicroCCD) && challenge.amountMicroCCD > 0;
    if (!amountOk || envelope.asset !== challenge.asset) {
      reasons.push("AMOUNT_MISMATCH");
    } else if (challenge.amountMicroCCD > envelope.capMicroCCD) {
      reasons.push("OVER_CAP");
    }

    // --- Counterparty ---
    if (envelope.counterparty !== challenge.payTo) {
      reasons.push("COUNTERPARTY_MISMATCH");
    }

    // --- Single-use nonce ---
    if (this.nonceStore.has(envelope.nonce)) reasons.push("NONCE_SPENT");

    const decision: Decision = reasons.length === 0 ? "ALLOW" : "DENY";

    if (decision === "ALLOW") {
      // Spend the nonce before returning, so a replayed envelope can
      // never produce a second ALLOW from this gate.
      this.nonceStore.spend(envelope.nonce, { spentAt: new Date(nowMs).toISOString() });
    }

    if (this.auditLog) {
      this.auditLog.append({
        timestamp: new Date(nowMs).toISOString(),
        challenge: { ...challenge },
        envelope,
        badge,
        decision,
        reasons,
      });
    }

    return { decision, reasons };
  }
}

/**
 * Functional form of Gate.evaluate for one-off callers:
 * evaluate(challenge, envelope, badge, deps).
 */
export async function evaluate(
  challenge: PaymentChallenge,
  envelope: AuthorizationEnvelope,
  badge: BadgeResult,
  deps: GateDeps,
): Promise<GateResult> {
  return new Gate(deps).evaluate(challenge, envelope, badge);
}
