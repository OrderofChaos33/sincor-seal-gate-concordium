# SINCOR SEAL-Gate — authorization gate for Concordium

A registered agent may only pay when a verified human's signed authorization
envelope says so — and every decision, allowed or denied, leaves an auditable
record whose hash can be anchored on-chain.

This package is the **gate logic only**. It makes no chain writes and holds no
secrets. Chain interaction sits behind the `Executor` interface
(`src/executor.ts`); the real Concordium implementation plugs in there.

## How it works

1. **Challenge.** A service presents an x402-style payment challenge:
   `{ resource, amountMicroCCD, payTo, asset: "CCD", network: "concordium-testnet", expiresAt }`.
2. **Badge check.** The agent's registry badge is verified against the hosted
   Agent Registry MCP REST endpoint
   (`GET https://agent-registry-mcp.concordium.com/v1/check-badge/{badge}?network=testnet`),
   normalized to `{ found, active, cardHashMatches, ownerAccount }`
   (`src/badge.ts`). The HTTP fetcher is injectable, so unit tests mock it.
3. **Envelope check.** The agent presents a SINCOR authorization envelope
   (13 fields, `src/envelope.ts`). The gate verifies the approver's
   signature and checks cap, counterparty, network, and both expiries
   (`src/gate.ts`).
4. **Decision.** `evaluate(challenge, envelope, badge)` returns
   `{ decision: "ALLOW" | "DENY", reasons: [...] }`. Every failing check
   contributes a reason code; ALLOW requires an empty reasons list.
   On ALLOW — and only on ALLOW — the envelope's nonce is spent,
   permanently.
5. **Audit + anchor.** Every evaluation is appended to a JSONL audit log
   (`src/audit.ts`) with the SHA-256 hash of the canonical envelope.
   `buildAnchorMemo(record)` returns the record's SHA-256 hex, which the
   executor anchors on-chain in a memo transfer, so the trail is
   independently checkable on CCDExplorer.

## Deny reason codes

| Code | Meaning |
|---|---|
| `BADGE_NOT_FOUND` | Registry has no on-chain agent record for the badge |
| `BADGE_INACTIVE` | Agent status is not Active |
| `CARD_HASH_MISMATCH` | Hosted Agent Card hash ≠ on-chain metadata hash |
| `BAD_SIGNATURE` | Envelope signature does not recover to `approver` |
| `ENVELOPE_EXPIRED` | Envelope `expiry` has passed |
| `CHALLENGE_EXPIRED` | Challenge `expiresAt` has passed |
| `NONCE_SPENT` | This envelope's nonce was already spent by an ALLOW |
| `OVER_CAP` | Challenge amount exceeds the envelope cap (`capMicroCCD`) |
| `AMOUNT_MISMATCH` | Asset differs between envelope and challenge, or the amount is not a positive integer |
| `COUNTERPARTY_MISMATCH` | Challenge `payTo` ≠ envelope `counterparty` |
| `NETWORK_MISMATCH` | Envelope network ≠ challenge network |

## The envelope and its canonical form

Fields, in canonical order: `version, capability, network, approver, agent,
counterparty, asset, capMicroCCD, nonce, issuedAt, expiry, purpose, signature`.

Canonical serialization is `JSON.stringify` of an object with keys in exactly
that order and no extra whitespace; numbers are JSON numbers and timestamps
are ISO-8601 UTC strings. The same logical envelope therefore always produces
the same bytes. The **signing payload** is the canonical serialization of the
12 unsigned fields (everything except `signature`); the **envelope hash**
used in the audit log is the SHA-256 of the canonical serialization of all
13 fields.

## Honesty lines (do not cross)

- **The envelope signature is EIP-191 `personal_sign` on the SINCOR layer**
  (ethers v6 `signMessage` / `verifyMessage`), made by the human approver's
  Ethereum key. It is **not** EIP-712 and it is **not** a Concordium-native
  signature. Concordium-side identity comes from the Agent Registry badge
  and the Concordium account that owns the agent NFT.
- **There is no revocation store.** The controls are **expiry +
  single-use nonce**, and that is stated plainly rather than dressed up.
  An envelope is valid until it expires or its nonce is spent.
- A nonce is spent **only on ALLOW**: a denied evaluation does not burn it,
  so a corrected challenge can still use a valid envelope — but an envelope
  that has paid once can never pay again.
- Amounts are microCCD integers (1 CCD = 1,000,000 microCCD); the cap is
  inclusive (amount exactly at the cap is allowed).

## Files

| File | What it is |
|---|---|
| `src/envelope.ts` | 13-field envelope, canonical serialization, EIP-191 sign/verify (SINCOR layer) |
| `src/badge.ts` | Agent Registry check-badge client with injectable fetcher |
| `src/gate.ts` | `Gate.evaluate`, deny reason codes, nonce stores (in-memory + append-only JSON file) |
| `src/audit.ts` | Append-only JSONL audit log, `recordHash`, `buildAnchorMemo` |
| `src/executor.ts` | `Executor` interface + `MockExecutor` (dry runs; no chain writes) |
| `scripts/check-badge-live.ts` | Live integration check against the hosted registry (not a unit test) |
| `scripts/demo-dry-run.ts` | End-to-end dry run: ALLOW → mock pay → anchor, then replay → DENY |

## Run it

```sh
npm install
npm test                    # unit suite (node:test; no network, no chain)
npm run typecheck           # tsc --noEmit
npm run check-badge:live    # live badge check for JyP9VvdgwCM9dfy6jNrE3
npm run demo                # dry run with MockExecutor
```

Test runner choice: **node:test** — Node 24 runs TypeScript natively, so the
suite needs no extra test-runner dependency and stays fully offline.
The only runtime dependency is ethers v6 (for EIP-191 sign/verify).
