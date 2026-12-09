# SINCOR Concordium chain module (TESTNET)

Builder A output for the Concordium Trusted Agents Hackathon entry
(SINCOR SEAL-Gate). Everything here is **testnet only** — throwaway
credentials, test CCD from the faucet, no real funds.

## Accounts (Concordium testnet, one test identity, two credentials)

| Role | Address | Credential deployment tx |
|---|---|---|
| Agent | `4NJN5wjYhvahxaPfKXCDnoe4g5uoobzzqBtvp8hashbGnr3mh6` | `e04f0560d3fdf3ca80544a81a84decca1213d642a2df9a20ad7a44d970a90805` |
| Counterparty | `4LBW9vFDDg9mB6EDkf3iByqvvAhYFYoX1ApJPeJGd4CogPp5yR` | `c76e48c785b8093bbf0750d5d71dd8d06294626df21740cbb3d6c80edd3f36bf` |

Both funded with one faucet drop each (20,000 test CCD per account).

## Proof transactions

- Smoke test (1 CCD, agent → counterparty, finalized):
  `b775578fe9fb706b90143892be2f61dbb9916b4383729bc692b35d09d9de043b`
  https://testnet.ccdscan.io/transaction/b775578fe9fb706b90143892be2f61dbb9916b4383729bc692b35d09d9de043b
  Balances: agent 20000 → 19993.687477 CCD (1 CCD sent + fees, incl. the
  credential-deployment fee settling); counterparty 20000 → 20001 CCD (Δ exactly +1).
- Memo transfer check (0.1 CCD with memo `SEAL-GATE audit anchor test`, finalized):
  `c8bcd9f87984c7336b6764132e62b7c787d3b747a7bcaadeb8daa84101464422`
  https://testnet.ccdscan.io/transaction/c8bcd9f87984c7336b6764132e62b7c787d3b747a7bcaadeb8daa84101464422

## API surface (`src/chain.ts`)

```ts
getClient(): ConcordiumGRPCClient            // grpc.testnet.concordium.com:20000, TLS
loadSecrets(path?): Secrets                   // reads ../secrets.local.json
getBalance(address): Promise<string>          // decimal CCD string
getBalanceMicroCcd(address): Promise<bigint>  // micro CCD (0n if account unknown)
transferCCD({ from, to, amountMicroCCD, memo? }, secrets?): Promise<string /* txHash hex */>
  // from: 'agent' | 'counterparty' | base58 address present in secrets
  // memo: UTF-8 string, max 256 bytes -> TransferWithMemo (audit anchoring)
waitForFinalized(txHash, timeoutMs?): Promise<BlockItemSummaryInBlock>
```

Pure helpers (`src/helpers.ts`, unit-tested): `ccdToMicroCcd`,
`microCcdToCcdString`, `encodeMemo`, `decodeMemo`.

## Commands

```bash
npm test        # unit tests for pure helpers (5 tests)
npm run setup   # identity + 2 accounts + faucet (resumable; refuses to redo a completed setup)
npm run smoke   # 1 CCD agent -> counterparty, waits for finalization, prints balances
npx tsx src/memo-check.ts   # 0.1 CCD memo-transfer proof
```

## Secrets

`secrets.local.json` in this folder (mode 0600, covered by `.gitignore`):
seed phrase, identity object, both account addresses + signing keys.
Testnet throwaway credentials only — never reuse anywhere else.

## Identity issuance — what actually worked (2026-12-08)

The wallet-SDK flow works, with two deviations from the current docs found
live against the deployed testnet services:

1. The `issuanceStart` URL in wallet-proxy `ip_info` metadata is
   `https://id-service.testnet.concordium.com/api/v0/identity`, which now
   rejects every request with HTTP 400 `Malformed request`. The same signed
   request against **`/api/v1/identity`** is accepted. Also, the `state`
   parameter must be `JSON.stringify({ idObjectRequest })` (the SDK example
   wallet's key name), not `{ identityRequest }` as the docs page shows.
2. The v1 endpoint 302-redirects to the test IP's verifier page
   (`id-verifier.testnet.concordium.com/api/verify/v1/<idCredPub>/<sig>`), a
   plain HTML form with no JavaScript. `src/setup.ts` POSTs that form
   directly (`/api/submit`) with clearly-test attribute values (firstName
   "Test", lastName "Agent", dob 19900101, passport "TEST0001", expiry
   2030-01), then follows the redirect chain back to
   `redirect_uri#code_uri=...` and retrieves the identity object. No browser
   or human step is required on testnet.

One SDK gotcha: submit credential deployments with
`serializeCredentialDeploymentPayload([sig], payload)` +
`client.sendCredentialDeploymentTransaction(bytes, expiry)`.
`serializeCredentialDeploymentTransactionForSubmission` includes the expiry
header in the bytes, and the node rejects that form with
`Deserialization error`.
