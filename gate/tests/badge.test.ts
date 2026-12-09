import { test } from "node:test";
import assert from "node:assert/strict";
import { checkBadge, normalizeBadgeResponse, type Fetcher } from "../src/badge.ts";

// Shape captured live on 2026-12-08 from
// GET https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VvdgwCM9dfy6jNrE3?network=testnet
const LIVE_SHAPE = {
  token_id: 1644,
  token_address: "JyP9VvdgwCM9dfy6jNrE3",
  agent_uri: "https://www.trialtrust.org/agent-cards/screening-specialist-v2.json",
  http_status: 200,
  card_sha256:
    "49b978f50b44e743bfc0fc8469ee1dd48cdc19dd62105b633b320abd888b209a",
  on_chain: {
    owner_account: "3FhTZDXKPLjAVo681rPgkzwdjkh6vePQCiiao1hKqhdvKuaagy",
    status: "Active",
    agent_uri: "https://www.trialtrust.org/agent-cards/screening-specialist-v2.json",
    metadata_hash_hex:
      "49b978f50b44e743bfc0fc8469ee1dd48cdc19dd62105b633b320abd888b209a",
  },
  checks: {
    on_chain_agent_found: true,
    status_active: true,
    has_agent_uri: true,
    card_fetched: true,
    hash_matches_on_chain: true,
    badge_present: true,
  },
  badge_valid: true,
  issues: [],
  network: "testnet",
};

function mockFetcher(body: unknown, status = 200): Fetcher {
  return async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });
}

test("normalizeBadgeResponse maps the live response shape", () => {
  const r = normalizeBadgeResponse(LIVE_SHAPE);
  assert.equal(r.found, true);
  assert.equal(r.active, true);
  assert.equal(r.cardHashMatches, true);
  assert.equal(r.ownerAccount, "3FhTZDXKPLjAVo681rPgkzwdjkh6vePQCiiao1hKqhdvKuaagy");
});

test("checkBadge calls the hosted endpoint URL for the badge on testnet", async () => {
  let seenUrl = "";
  const fetcher: Fetcher = async (url) => {
    seenUrl = String(url);
    return { status: 200, ok: true, json: async () => LIVE_SHAPE };
  };
  const r = await checkBadge("JyP9VvdgwCM9dfy6jNrE3", { fetcher });
  assert.equal(
    seenUrl,
    "https://agent-registry-mcp.concordium.com/v1/check-badge/JyP9VvdgwCM9dfy6jNrE3?network=testnet",
  );
  assert.equal(r.found, true);
});

test("a badge the registry does not know normalizes to found=false", async () => {
  const body = {
    checks: { on_chain_agent_found: false, status_active: false, hash_matches_on_chain: false },
    on_chain: null,
    badge_valid: false,
    issues: ["agent not found"],
  };
  const r = await checkBadge("NoSuchBadge", { fetcher: mockFetcher(body, 404) });
  assert.equal(r.found, false);
  assert.equal(r.active, false);
  assert.equal(r.cardHashMatches, false);
  assert.equal(r.ownerAccount, null);
});

test("inactive status and hash mismatch are surfaced, not hidden", () => {
  const r = normalizeBadgeResponse({
    ...LIVE_SHAPE,
    on_chain: { ...LIVE_SHAPE.on_chain, status: "Suspended" },
    checks: { ...LIVE_SHAPE.checks, status_active: false, hash_matches_on_chain: false },
  });
  assert.equal(r.found, true);
  assert.equal(r.active, false);
  assert.equal(r.cardHashMatches, false);
});

test("HTTP failure throws so the caller can deny/fail loudly", async () => {
  await assert.rejects(
    () => checkBadge("X", { fetcher: mockFetcher({ error: "boom" }, 500) }),
    /500/,
  );
});
