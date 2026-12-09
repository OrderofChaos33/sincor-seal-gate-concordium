import { test } from "node:test";
import assert from "node:assert/strict";
import { MockExecutor, type Executor } from "../src/executor.ts";
import { baseChallenge } from "./helpers.ts";

test("MockExecutor satisfies the Executor interface and returns tx hashes", async () => {
  const executor: Executor = new MockExecutor();
  const pay = await executor.pay(baseChallenge());
  assert.match(pay.txHash, /^[0-9a-f]{64}$/);
  const anchor = await executor.anchor("a".repeat(64));
  assert.match(anchor.txHash, /^[0-9a-f]{64}$/);
});

test("MockExecutor is deterministic and records its calls for demo assertions", async () => {
  const m = new MockExecutor();
  const a = await m.pay(baseChallenge());
  const b = await new MockExecutor().pay(baseChallenge());
  assert.equal(a.txHash, b.txHash);
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0].kind, "pay");
});
