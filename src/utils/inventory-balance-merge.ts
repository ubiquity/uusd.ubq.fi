import type { TokenBalance } from "../types/inventory.types.ts";

export function balanceAddressKey(address: string): string {
  return address.toLowerCase();
}

/**
 * Merge partial refresh rows into the cached inventory snapshot without
 * collapsing distinct contracts that share a symbol.
 */
export function mergeRefreshTokenBalances(existing: TokenBalance[], updates: TokenBalance[]): TokenBalance[] {
  const merged = existing.map((balance) => ({ ...balance }));

  updates.forEach((newBalance) => {
    const existingIndex = merged.findIndex(
      (candidate) => balanceAddressKey(candidate.address) === balanceAddressKey(newBalance.address),
    );

    if (existingIndex >= 0) {
      if (newBalance.balance !== undefined && newBalance.usdValue !== undefined) {
        merged[existingIndex] = newBalance;
      }
    } else {
      merged.push(newBalance);
    }
  });

  return merged;
}

/**
 * Full core-token refresh replaces only the tokens that were re-fetched and
 * keeps other still-owned tokens in the cache.
 */
export function mergeCoreTokenLoad(existing: TokenBalance[], coreBalances: TokenBalance[]): TokenBalance[] {
  const refreshedAddresses = new Set(coreBalances.map((balance) => balanceAddressKey(balance.address)));
  const preservedBalances = existing.filter((balance) => !refreshedAddresses.has(balanceAddressKey(balance.address)));
  return [...coreBalances, ...preservedBalances];
}