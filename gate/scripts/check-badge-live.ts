/**
 * check-badge-live.ts — LIVE integration check (not part of the unit suite).
 *
 * Queries the hosted Agent Registry MCP REST endpoint for the known-good
 * test badge and prints the normalized BadgeResult.
 *
 * Usage: npm run check-badge:live -- [badge] [network]
 * Defaults: badge JyP9VvdgwCM9dfy6jNrE3, network testnet.
 */
import { checkBadge } from "../src/badge.ts";

const badge = process.argv[2] ?? "JyP9VvdgwCM9dfy6jNrE3";
const network = process.argv[3] ?? "testnet";

const result = await checkBadge(badge, { network });
console.log(JSON.stringify({ badge, network, result }, null, 2));
if (!result.found) {
  console.error("WARNING: badge not found");
  process.exitCode = 1;
}
