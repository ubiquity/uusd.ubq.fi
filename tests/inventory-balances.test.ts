import { describe, expect, it } from "bun:test";
import type { Address } from "viem";
import { mergeTokenBalances } from "../src/utils/inventory-balances.ts";
import type { TokenBalance } from "../src/types/inventory.types.ts";

const bal = (symbol: string, address: string, balance: bigint, usdValue = 1): TokenBalance => ({
  symbol,
  address: address as Address,
  balance,
  decimals: 18,
  usdValue,
});

const A = "0x00000000000000000000000000000000000000aA";
const B = "0x00000000000000000000000000000000000000Bb";
const C = "0x00000000000000000000000000000000000000Cc";

describe("mergeTokenBalances", () => {
  it("keeps same-symbol contracts distinct (address-keyed)", () => {
    const merged = mergeTokenBalances([bal("USDC", A, 10n)], [bal("USDC", B, 20n)]);
    expect(merged).toHaveLength(2);
    expect(merged.map((t) => t.balance)).toEqual([10n, 20n]);
  });

  it("partial core refresh preserves still-owned non-core tokens", () => {
    const existing = [bal("LUSD", A, 5n), bal("USDC", B, 7n)];
    const merged = mergeTokenBalances(existing, [bal("LUSD", A, 9n)]);
    expect(merged).toHaveLength(2);
    expect(merged.find((t) => t.address === B)?.balance).toBe(7n);
    expect(merged.find((t) => t.address === A)?.balance).toBe(9n);
  });

  it("matches addresses case-insensitively and does not duplicate", () => {
    const merged = mergeTokenBalances([bal("UBQ", A, 1n)], [bal("UBQ", A.toLowerCase(), 2n)]);
    expect(merged).toHaveLength(1);
    expect(merged[0].balance).toBe(2n);
  });

  it("keeps the cached entry when incoming data is invalid", () => {
    const invalid = { ...bal("UBQ", C, 3n), usdValue: undefined };
    const merged = mergeTokenBalances([bal("UBQ", C, 3n)], [invalid]);
    expect(merged).toHaveLength(1);
    expect(merged[0].usdValue).toBe(1);
  });
});
