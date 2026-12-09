/**
 * executor.ts — the seam between the gate and the chain.
 *
 * The gate decides; an Executor acts. Builder A's Concordium chain module
 * will provide the real implementation (CCD transfer for `pay`, memo
 * transfer for `anchor`). Everything in this package is written against
 * this interface only, so the real executor drops in without gate changes.
 *
 * MockExecutor is for tests and demo dry runs: it performs NO chain
 * writes and returns deterministic SHA-256-derived fake tx hashes.
 */
import { createHash } from "node:crypto";
import type { PaymentChallenge } from "./gate.ts";

export interface Executor {
  /** Pay the challenge amount to challenge.payTo. Returns the payment tx hash. */
  pay(challenge: PaymentChallenge): Promise<{ txHash: string }>;
  /**
   * Anchor an audit memo on-chain (a memo transfer carrying `memoHex`,
   * the SHA-256 hex from audit.buildAnchorMemo). Returns the anchor tx hash.
   */
  anchor(memoHex: string): Promise<{ txHash: string }>;
}

export interface MockCall {
  kind: "pay" | "anchor";
  detail: string;
}

/** Dry-run executor: no chain writes, deterministic fake hashes, call log. */
export class MockExecutor implements Executor {
  readonly calls: MockCall[] = [];

  async pay(challenge: PaymentChallenge): Promise<{ txHash: string }> {
    const detail = `pay:${challenge.payTo}:${challenge.amountMicroCCD}:${challenge.resource}`;
    this.calls.push({ kind: "pay", detail });
    return { txHash: createHash("sha256").update(detail, "utf8").digest("hex") };
  }

  async anchor(memoHex: string): Promise<{ txHash: string }> {
    const detail = `anchor:${memoHex}`;
    this.calls.push({ kind: "anchor", detail });
    return { txHash: createHash("sha256").update(detail, "utf8").digest("hex") };
  }
}
