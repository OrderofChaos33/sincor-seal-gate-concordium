import { test } from "node:test";
import assert from "node:assert/strict";
import { Wallet } from "ethers";
import {
  ENVELOPE_FIELD_ORDER,
  canonicalEnvelope,
  canonicalSigningPayload,
  signEnvelope,
  verifyEnvelopeSignature,
} from "../src/envelope.ts";
import { baseUnsigned, signedEnvelope, TEST_PRIVATE_KEY, TEST_APPROVER } from "./helpers.ts";

test("canonical serialization uses the documented stable field order", async () => {
  const env = await signedEnvelope();
  const parsed = JSON.parse(canonicalEnvelope(env));
  assert.deepEqual(Object.keys(parsed), [...ENVELOPE_FIELD_ORDER]);
  assert.equal(ENVELOPE_FIELD_ORDER.length, 13);
});

test("canonical serialization is deterministic regardless of input key order", async () => {
  const env = await signedEnvelope();
  const shuffled: Record<string, unknown> = {};
  for (const key of Object.keys(env).reverse()) {
    shuffled[key] = (env as unknown as Record<string, unknown>)[key];
  }
  assert.equal(
    canonicalEnvelope(shuffled as unknown as typeof env),
    canonicalEnvelope(env),
  );
});

test("signing payload excludes the signature field", async () => {
  const env = await signedEnvelope();
  const payload = JSON.parse(canonicalSigningPayload(env));
  assert.equal("signature" in payload, false);
  assert.equal(Object.keys(payload).length, 12);
});

test("EIP-191 signature verifies against the approver address", async () => {
  const env = await signedEnvelope();
  assert.equal(env.approver, TEST_APPROVER);
  assert.equal(verifyEnvelopeSignature(env), true);
});

test("tampering with any signed field breaks verification", async () => {
  const env = await signedEnvelope();
  const tampered = { ...env, capMicroCCD: env.capMicroCCD * 10 };
  assert.equal(verifyEnvelopeSignature(tampered), false);
});

test("a signature from a different key does not verify as the approver", async () => {
  const other = new Wallet(
    "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  );
  const env = await signEnvelope(baseUnsigned(), other);
  assert.equal(verifyEnvelopeSignature(env), false);
});

test("malformed signature returns false instead of throwing", async () => {
  const env = await signedEnvelope();
  assert.equal(verifyEnvelopeSignature({ ...env, signature: "0xdeadbeef" }), false);
});

test("signEnvelope works with a raw private key signer", async () => {
  const env = await signEnvelope(baseUnsigned({ nonce: "nonce-pk" }), TEST_PRIVATE_KEY);
  assert.equal(verifyEnvelopeSignature(env), true);
});
