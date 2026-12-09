/**
 * badge.ts — client for the hosted Concordium Agent Registry MCP REST API.
 *
 * Endpoint (verified live 2026-12-08):
 *   GET https://agent-registry-mcp.concordium.com/v1/check-badge/{badge}?network=testnet
 *
 * The raw response is rich (token id, card URL, on-chain record, a `checks`
 * object, issues list). The gate only needs four facts, so this module
 * normalizes the response down to a BadgeResult and nothing else.
 *
 * The HTTP fetcher is injectable: unit tests pass a mock, production code
 * uses the global `fetch`. Unit tests never touch the network.
 */

/** Minimal fetch-shaped response so tests can mock without a framework. */
export interface FetchResponseLike {
  status: number;
  ok: boolean;
  json(): Promise<unknown>;
}

/** Injectable HTTP fetcher: given a URL, return a fetch-like response. */
export type Fetcher = (url: string) => Promise<FetchResponseLike>;

export interface BadgeResult {
  /** The registry knows this agent (on-chain agent record found). */
  found: boolean;
  /** The agent's registry status is Active. */
  active: boolean;
  /** The hosted Agent Card's SHA-256 matches the on-chain metadata hash. */
  cardHashMatches: boolean;
  /** Concordium account that owns the agent NFT, or null if not found. */
  ownerAccount: string | null;
}

export const BADGE_API_BASE = "https://agent-registry-mcp.concordium.com";

const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url);
  return { status: res.status, ok: res.ok, json: () => res.json() };
};

/**
 * Normalize a raw check-badge response into a BadgeResult.
 * Tolerant of missing sub-objects: anything absent reads as false/null,
 * which makes the gate deny rather than crash.
 */
export function normalizeBadgeResponse(raw: unknown): BadgeResult {
  const body = (raw ?? {}) as Record<string, any>;
  const checks = (body.checks ?? {}) as Record<string, any>;
  const onChain = (body.on_chain ?? null) as Record<string, any> | null;

  const found =
    checks.on_chain_agent_found === true ||
    (onChain !== null && typeof body.token_id === "number");
  const active =
    checks.status_active === true || onChain?.status === "Active";
  const cardHashMatches = checks.hash_matches_on_chain === true;
  const ownerAccount =
    typeof onChain?.owner_account === "string" ? onChain.owner_account : null;

  return { found, active: active && found, cardHashMatches, ownerAccount };
}

/**
 * Query the hosted registry for a badge token address
 * (e.g. "JyP9VvdgwCM9dfy6jNrE3") and return the normalized result.
 * Throws on HTTP failure so the caller decides how to fail (the gate
 * treats an unreachable registry as "cannot verify" — never as a pass).
 */
export async function checkBadge(
  badge: string,
  options: { fetcher?: Fetcher; network?: string; baseUrl?: string } = {},
): Promise<BadgeResult> {
  const fetcher = options.fetcher ?? defaultFetcher;
  const network = options.network ?? "testnet";
  const base = options.baseUrl ?? BADGE_API_BASE;
  const url = `${base}/v1/check-badge/${encodeURIComponent(badge)}?network=${encodeURIComponent(network)}`;
  const res = await fetcher(url);
  if (res.status === 404) {
    // A 404 still carries a JSON body describing the miss; normalize it
    // (it will read found=false) instead of throwing.
    return normalizeBadgeResponse(await res.json().catch(() => ({})));
  }
  if (!res.ok) {
    throw new Error(`check-badge request failed: HTTP ${res.status} for ${url}`);
  }
  return normalizeBadgeResponse(await res.json());
}
