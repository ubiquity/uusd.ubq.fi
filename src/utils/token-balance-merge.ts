import type { TokenBalance } from "../types/inventory.types.ts";

function addressKey(address: string): string {
  return address.toLowerCase();
}

/**
 * Merge incoming balances into the cached snapshot, keyed by contract
 * address. Two contracts can share a symbol, so symbol must never be the
 * identity: same-symbol holdings stay distinct, and tokens absent from a
 * partial update are preserved. An update for a known address is applied
 * only when it carries valid data, matching the previous behaviour.
 */
export function mergeTokenBalanceUpdates(existing: TokenBalance[], updates: TokenBalance[]): TokenBalance[] {
  const merged = [...existing];

  for (const update of updates) {
    const existingIndex = merged.findIndex((balance) => addressKey(balance.address) === addressKey(update.address));

    if (existingIndex >= 0) {
      if (update.balance !== undefined && update.usdValue !== undefined) {
        merged[existingIndex] = update;
      } else {
        console.error(`INVALID DATA for ${update.symbol} - not updating. Balance: ${update.balance}, USD: ${update.usdValue}`);
      }
    } else {
      merged.push(update);
    }
  }

  return merged;
}

/**
 * A core-token refresh only re-fetches the core tokens. Merge it into the
 * existing snapshot instead of replacing it, so still-owned non-core
 * tokens remain in the inventory and stay selectable.
 */
export function mergeCoreTokenRefresh(existing: TokenBalance[], refreshed: TokenBalance[]): TokenBalance[] {
  const refreshedAddresses = new Set(refreshed.map((balance) => addressKey(balance.address)));
  const preserved = existing.filter((balance) => !refreshedAddresses.has(addressKey(balance.address)));
  return [...refreshed, ...preserved];
}
