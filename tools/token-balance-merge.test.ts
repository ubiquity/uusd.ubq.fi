import { describe, expect, test } from "bun:test";
import type { Address } from "viem";
import type { TokenBalance } from "../src/types/inventory.types.ts";
import { mergeCoreTokenRefresh, mergeTokenBalanceUpdates } from "../src/utils/token-balance-merge.ts";

const balance = (symbol: string, address: string, amount: bigint, usdValue = 1): TokenBalance => ({
  symbol,
  address: address as Address,
  balance: amount,
  decimals: 18,
  usdValue,
});

const LUSD = "0x00000000000000000000000000000000000000aA";
const USDC_ONE = "0x00000000000000000000000000000000000000Bb";
const USDC_TWO = "0x00000000000000000000000000000000000000Cc";

describe("mergeTokenBalanceUpdates", () => {
  test("keeps same-symbol contracts as distinct holdings", () => {
    const merged = mergeTokenBalanceUpdates([balance("USDC", USDC_ONE, 10n)], [balance("USDC", USDC_TWO, 20n)]);

    expect(merged).toHaveLength(2);
    expect(merged.map((token) => token.balance)).toEqual([10n, 20n]);
  });

  test("updates only the contract whose address matches", () => {
    const existing = [balance("USDC", USDC_ONE, 10n), balance("USDC", USDC_TWO, 20n)];
    const merged = mergeTokenBalanceUpdates(existing, [balance("USDC", USDC_TWO, 25n)]);

    expect(merged.map((token) => token.balance)).toEqual([10n, 25n]);
  });

  test("matches addresses case-insensitively without duplicating", () => {
    const merged = mergeTokenBalanceUpdates([balance("LUSD", LUSD, 1n)], [balance("LUSD", LUSD.toLowerCase(), 2n)]);

    expect(merged).toHaveLength(1);
    expect(merged[0].balance).toBe(2n);
  });

  test("preserves tokens absent from a partial update", () => {
    const existing = [balance("LUSD", LUSD, 5n), balance("USDC", USDC_ONE, 7n)];
    const merged = mergeTokenBalanceUpdates(existing, [balance("LUSD", LUSD, 9n)]);

    expect(merged).toHaveLength(2);
    expect(merged.find((token) => token.address === USDC_ONE)?.balance).toBe(7n);
  });

  test("keeps the cached entry when an update carries invalid data", () => {
    const invalid = { ...balance("LUSD", LUSD, 3n), usdValue: undefined };
    const merged = mergeTokenBalanceUpdates([balance("LUSD", LUSD, 3n, 4)], [invalid]);

    expect(merged).toHaveLength(1);
    expect(merged[0].usdValue).toBe(4);
  });
});

describe("mergeCoreTokenRefresh", () => {
  test("preserves still-owned non-core tokens after a core-only refresh", () => {
    const existing = [balance("LUSD", LUSD, 1n), balance("USDC", USDC_ONE, 7n)];
    const merged = mergeCoreTokenRefresh(existing, [balance("LUSD", LUSD, 2n)]);

    expect(merged).toHaveLength(2);
    expect(merged.find((token) => token.address === LUSD)?.balance).toBe(2n);
    expect(merged.find((token) => token.address === USDC_ONE)?.balance).toBe(7n);
  });

  test("does not duplicate a refreshed token present in the snapshot", () => {
    const existing = [balance("LUSD", LUSD, 1n)];
    const merged = mergeCoreTokenRefresh(existing, [balance("LUSD", LUSD.toLowerCase(), 2n)]);

    expect(merged).toHaveLength(1);
    expect(merged[0].balance).toBe(2n);
  });
});
