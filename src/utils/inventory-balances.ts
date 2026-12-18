import type { TokenBalance } from "../types/inventory.types.ts";

/**
 * Merge incoming token balances into the cached wallet snapshot.
 *
 * Balances are keyed by contract address, never by symbol: two contracts can
 * share a symbol and must remain distinct holdings. Tokens absent from
 * `incoming` are preserved, so a partial (core-token-only) refresh cannot
 * drop still-owned tokens from the snapshot. An incoming entry replaces the
 * cached one for the same address only when it carries valid data
 * (balance and usdValue), matching the previous no-fallback behaviour.
 */
export function mergeTokenBalances(existing: TokenBalance[], incoming: TokenBalance[]): TokenBalance[] {
  const merged = [...existing];
  for (const next of incoming) {
    const index = merged.findIndex((item) => item.address.toLowerCase() === next.address.toLowerCase());
    if (index >= 0) {
      if (next.balance !== undefined && next.usdValue !== undefined) {
        merged[index] = next;
      } else {
        console.error(`INVALID DATA for ${next.symbol} - not updating. Balance: ${next.balance}, USD: ${next.usdValue}`);
      }
    } else {
      merged.push(next);
    }
  }
  return merged;
}
