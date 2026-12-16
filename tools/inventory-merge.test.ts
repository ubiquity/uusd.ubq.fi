#!/usr/bin/env bun

import { describe, expect, test } from "bun:test";
import type { Address } from "viem";
import { mergeCoreTokenLoad, mergeRefreshTokenBalances } from "../src/utils/inventory-balance-merge.ts";

const addr = (hex: string) => hex as Address;

describe("mergeRefreshTokenBalances", () => {
  test("keeps both contracts when they share a symbol", () => {
    const existing = [
      {
        symbol: "FOO",
        address: addr("0x00000000000000000000000000000000000000a1"),
        balance: 10n,
        decimals: 18,
        usdValue: 1,
      },
      {
        symbol: "FOO",
        address: addr("0x00000000000000000000000000000000000000b2"),
        balance: 20n,
        decimals: 18,
        usdValue: 2,
      },
    ];
    const updates = [
      {
        symbol: "FOO",
        address: addr("0x00000000000000000000000000000000000000a1"),
        balance: 11n,
        decimals: 18,
        usdValue: 1.1,
      },
    ];

    const merged = mergeRefreshTokenBalances(existing, updates);
    expect(merged).toHaveLength(2);
    expect(merged[0].balance).toBe(11n);
    expect(merged[1].balance).toBe(20n);
  });
});

describe("mergeCoreTokenLoad", () => {
  test("preserves non-core tokens after a core refresh", () => {
    const existing = [
      {
        symbol: "LUSD",
        address: addr("0x0000000000000000000000000000000000000c01"),
        balance: 1n,
        decimals: 18,
        usdValue: 1,
      },
      {
        symbol: "ALT",
        address: addr("0x0000000000000000000000000000000000000d02"),
        balance: 5n,
        decimals: 18,
        usdValue: 5,
      },
    ];
    const core = [
      {
        symbol: "LUSD",
        address: addr("0x0000000000000000000000000000000000000c01"),
        balance: 2n,
        decimals: 18,
        usdValue: 2,
      },
    ];

    const merged = mergeCoreTokenLoad(existing, core);
    expect(merged.map((b) => b.address.toLowerCase())).toEqual([
      "0x0000000000000000000000000000000000000c01",
      "0x0000000000000000000000000000000000000d02",
    ]);
    expect(merged[0].balance).toBe(2n);
    expect(merged[1].balance).toBe(5n);
  });
});