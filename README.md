# SINCOR SEAL-Gate: accountable agent payments on Concordium

I am Court Paul Jansma, founder of SINCOR Business Solutions. My agents already
pay for APIs and services on their own. What they could not do, until this
build, is prove that a named human stands behind their spending. SEAL-Gate is
my fix for that, built on Concordium testnet for the Concordium Trusted Agents
Hackathon.

## What it is

An agent that can only pay when a human says so, in writing, with a signature.

The agent is registered in the CIS-8004 Agent Registry on Concordium testnet
(contract 12802,0). Its Agent Card is hosted in public, and the SHA-256 of that
card is anchored on-chain at registration. Before any payment, the gate checks
the agent live against the registry: the agent has to be found, its status has
to be Active, and the hosted card hash has to match the on-chain anchor. If any
of that fails, nothing moves.

## How it works

1. A service issues a payment challenge: resource, amount, payTo, expiry. The
   shape follows the x402 pattern, implemented natively against CCD transfers.
2. The agent presents a SINCOR authorization envelope. Thirteen fields: who
   approved it, which agent, which counterparty, the cap, the purpose, an
   expiry, and a single-use nonce. The approver signs it.
3. The gate runs every check. Signature, cap, counterparty, purpose, both
   expiries, nonce, badge. One failure means DENY, and no payment moves.
4. On ALLOW, and only on ALLOW, the nonce is spent for good, the payment goes
   out on Concordium testnet, and the audit record for that decision is hashed
   and anchored on-chain in a memo transfer. Anyone can recompute the hash
   from the audit log and match it against the memo on the explorer.

The demo in `demo/run-demo.ts` runs the whole story live: one ALLOW with a
real 5 CCD payment and a real anchor transaction, then three denials. Expired
envelope, denied. Amount over the cap, denied. The same envelope replayed,
denied, because its nonce is already spent.

## The honest lines

I would rather state these plainly than dress them up.

- The envelope signature is EIP-191 personal_sign, and it lives on the SINCOR
  layer. It is not EIP-712 and it is not a Concordium-native signature.
  Concordium-side identity comes from the registry badge and the Concordium
  account that owns the agent NFT.
- There is no revocation store. The controls are expiry and the single-use
  nonce. An envelope is good until it expires or it pays once, whichever
  comes first.
- The testnet identity behind the demo accounts is a test identity, issued
  without real-world verification. Mainnet means my own verified Concordium
  ID, and that step is mine to take, not the code's.
- The Agent Card is hosted at
  https://raw.githubusercontent.com/OrderofChaos33/SINCOR2/concordium-seal-gate/agent-card.json
  and a copy is mirrored in this repo as `agent-card.json`. The bytes are the
  bytes the on-chain hash was computed over.

## Layout

- `gate/` is the authorization gate. Envelope, badge check, decision logic,
  audit log, and the executor interface. It makes no chain writes on its own.
- `chain/` is the Concordium testnet module. Accounts, CCD transfers, memo
  transfers, and the contract-update sender used for registry registration.
- `demo/` is the live demo script described above.
- `agent-card.json` is the registered agent's card, exactly as hashed.

## Run it

Gate tests (offline, no chain, no network):

```sh
cd gate
npm install
npm test
```

Live demo (testnet; needs the testnet accounts in `chain/secrets.local.json`,
which is never committed):

```sh
cd chain && npm install
cd ../gate && npm install
cd ../demo
../chain/node_modules/.bin/tsx run-demo.ts
```

The demo writes `demo-output.json`, `audit.jsonl`, and `spent-nonces.json`
next to the script, with every evaluation, both transaction hashes, and the
balances before and after.

## Why Concordium

SINCOR sells being the solution, and accountability is the product here. An
agent economy where nobody can answer "who authorized that payment" is not an
economy I want to build on. Concordium is the chain that treats identity as a
first-class thing instead of an afterthought, so it is where this layer
belongs.
