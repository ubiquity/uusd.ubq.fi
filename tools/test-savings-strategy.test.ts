import { describe, expect, mock, test } from "bun:test";
import type { WalletService } from "../src/services/wallet-service.ts";
import {
  MAX_SAVINGS_AMOUNT,
  minimumAmount,
  parseSavingsAmount,
  Q96,
  savingsLiquidity,
  savingsPositionTicks,
  savingsPrincipal,
  SQRT_LOWER,
  SQRT_UPPER,
} from "../src/utils/savings-utils.ts";

// The checkout has no installed npm dependencies. Mock the viem/RPC boundary,
// retaining every ABI argument so the execution plan can be asserted offline.
const encoded = new Map<string, { kind: string; args?: unknown[]; types?: unknown; values?: unknown[] }>();
function encode(value: { kind: string; args?: unknown[]; types?: unknown; values?: unknown[] }): `0x${string}` {
  const key = `0x${(encoded.size + 1).toString(16).padStart(64, "0")}` as const;
  encoded.set(key, value);
  return key;
}
const tokenAbi = ["erc20"];
mock.module("viem", () => ({
  parseAbi: (abi: string[]) => abi,
  erc20Abi: tokenAbi,
  encodeAbiParameters: (types: unknown, values: unknown[]) => encode({ kind: "parameters", types, values }),
  encodeFunctionData: ({ functionName, args }: { functionName: string; args: unknown[] }) => encode({ kind: functionName, args }),
  keccak256: () => `0x${"0".repeat(64)}`,
  parseEventLogs: ({ abi, logs }: { abi: unknown; logs: Array<{ kind: string }> }) =>
    logs.filter((log) => log.kind === (abi === tokenAbi ? "erc20" : "erc721")),
}));
const { SavingsService } = await import("../src/services/savings-service.ts");
const { SAVINGS_POOL, SAVINGS_CONTRACTS } = await import("../src/contracts/savings.ts");
const { ADDRESSES } = await import("../src/contracts/constants.ts");
const account = "0x1111111111111111111111111111111111111111";
const otherAccount = "0x2222222222222222222222222222222222222222";
const unit = 10n ** 18n;
const depositAmount = 100n * unit;
const actualOutput = 499n * unit / 10n;
const positionInfo = (BigInt.asUintN(24, -1n) << 8n) | (1n << 32n);

function harness() {
  const saved = new Map<string, string>();
  const sent: Array<{ hash: `0x${string}`; to: string; data: string; kind: string }> = [];
  const state = {
    chainId: 1,
    active: account as string | null,
    walletAccount: account,
    price: Q96,
    balance: 1000n * unit,
    owner: account,
    pool: { ...SAVINGS_POOL },
    info: positionInfo,
    failSend: "",
    revert: "",
    timeout: "",
    replacement: "",
    omitMintTransfer: false,
    onReceipt: (_kind: string) => {},
  };
  const storage = {
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, value: string) => {
      saved.set(key, value);
    },
    removeItem: (key: string) => {
      saved.delete(key);
    },
  };
  const publicClient = {
    async readContract({ functionName, address }: { functionName: string; address: string }) {
      switch (functionName) {
        case "getSlot0":
          return [state.price, 0, 0, 100];
        case "balanceOf":
          return state.balance;
        case "get_dy":
          return 50n * unit;
        case "allowance":
          return address === SAVINGS_CONTRACTS.permit2 ? [0n, 0, 0] : 0n;
        case "ownerOf":
          return state.owner;
        case "getPoolAndPositionInfo":
          return [state.pool, state.info];
        case "getPositionLiquidity":
          return savingsLiquidity(50n * unit, actualOutput, Q96);
        default:
          throw new Error(`Unexpected read: ${functionName}`);
      }
    },
    async call() {},
    async waitForTransactionReceipt({ hash, onReplaced }: {
      hash: string;
      onReplaced?: (replacement: { reason: string; transaction: { hash: string } }) => void;
    }) {
      const transaction = sent.find((entry) => entry.hash === hash);
      if (!transaction) throw new Error("Unknown transaction");
      if (transaction.kind === state.timeout) {
        state.timeout = "";
        throw new Error("Receipt unavailable");
      }
      if (transaction.kind === state.replacement) {
        state.replacement = "";
        onReplaced?.({ reason: "cancelled", transaction: { hash: `0x${"f".repeat(64)}` } });
      }
      state.onReceipt(transaction.kind);
      const logs = transaction.kind === "exchange"
        ? [
          { kind: "erc20", address: SAVINGS_POOL.currency1, args: { to: account, value: actualOutput } },
          { kind: "erc20", address: SAVINGS_POOL.currency0, args: { to: account, value: 999n * unit } },
          { kind: "erc20", address: SAVINGS_POOL.currency1, args: { to: otherAccount, value: 888n * unit } },
        ]
        : transaction.kind === "multicall" && !state.omitMintTransfer
        ? [{ kind: "erc721", address: SAVINGS_CONTRACTS.positionManager, args: { from: SAVINGS_POOL.hooks, to: account, tokenId: 42n } }]
        : [];
      return { transactionHash: hash, status: transaction.kind === state.revert ? "reverted" : "success", logs };
    },
  };
  const walletClient = {
    getChainId: async () => state.chainId,
    getAddresses: async () => [state.walletAccount],
    async sendTransaction({ to, data }: { to: string; data: string }) {
      const kind = encoded.get(data)?.kind ?? "unknown";
      if (kind === state.failSend) throw new Error("User rejected request");
      const hash = `0x${(sent.length + 1000).toString(16).padStart(64, "0")}` as const;
      sent.push({ hash, to, data, kind });
      return hash;
    },
  };
  const wallet = {
    getAccount: () => state.active,
    getWalletClient: () => walletClient,
    getPublicClient: () => publicClient,
    getChain: () => ({ id: 1 }),
  } as unknown as WalletService;
  return { state, saved, sent, service: new SavingsService(wallet, storage), storage, wallet };
}
const progress = (_message: string) => {};
function mintPlan(sent: ReturnType<typeof harness>["sent"]) {
  const transaction = sent.findLast((entry) => entry.kind === "multicall");
  const calls = encoded.get(transaction?.data ?? "")?.args?.[0] as string[];
  const modify = encoded.get(calls[calls.length - 1]);
  const unlock = encoded.get(modify?.args?.[0] as string);
  const params = unlock?.values?.[1] as string[];
  return { calls, actions: unlock?.values?.[0], mint: encoded.get(params[0])?.values, settle: encoded.get(params[1])?.values };
}

describe("savings fixed-point math", () => {
  test("parses base units without floating point and enforces size/precision", () => {
    expect(parseSavingsAmount(" 1.000000000000000001 ")).toBe(unit + 1n);
    expect(parseSavingsAmount("0.000000000000000002")).toBe(2n);
    for (const value of ["", "0", "-1", "1e3", "NaN", "1.0000000000000000001", (MAX_SAVINGS_AMOUNT + 1n).toString()]) {
      expect(() => parseSavingsAmount(value)).toThrow();
    }
  });
  test("fits liquidity within both token budgets with slippage headroom", () => {
    for (const price of [SQRT_LOWER + (Q96 - SQRT_LOWER) / 2n, Q96, Q96 + (SQRT_UPPER - Q96) / 2n]) {
      const liquidity = savingsLiquidity(50n * unit, actualOutput, price);
      const [amount0, amount1] = savingsPrincipal(liquidity, price);
      expect(liquidity).toBeGreaterThan(0n);
      expect(amount0).toBeLessThanOrEqual(50n * unit);
      expect(amount1).toBeLessThanOrEqual(actualOutput);
      expect(minimumAmount(10000n)).toBe(9950n);
    }
    for (const price of [SQRT_LOWER, SQRT_UPPER, 0n]) expect(() => savingsLiquidity(unit, unit, price)).toThrow("out of range");
  });
  test("withdrawal amounts clamp at range boundaries and decode signed ticks", () => {
    const liquidity = savingsLiquidity(unit, unit, Q96);
    expect(savingsPrincipal(liquidity, SQRT_LOWER - 1n)[1]).toBe(0n);
    expect(savingsPrincipal(liquidity, SQRT_UPPER + 1n)[0]).toBe(0n);
    expect(savingsPositionTicks(positionInfo)).toEqual([-1, 1]);
  });
});

describe("savings transaction execution", () => {
  test("swaps half, uses actual receipts, bounds approvals, and mints a wallet-owned v4 position", async () => {
    const { service, sent } = harness();
    expect(await service.deposit(depositAmount, progress)).toMatchObject({ tokenId: 42n });
    const swap = encoded.get(sent.find((entry) => entry.kind === "exchange")?.data ?? "");
    expect(swap?.args).toEqual([0n, 1n, 50n * unit, minimumAmount(50n * unit)]);
    const plan = mintPlan(sent);
    expect(plan.actions).toBe("0x020d");
    expect(plan.calls).toHaveLength(1);
    expect(plan.mint?.slice(0, 3)).toEqual([SAVINGS_POOL, -1, 1]);
    expect(plan.mint?.slice(4)).toEqual([50n * unit, actualOutput, account, "0x"]);
    expect(plan.settle).toEqual([SAVINGS_POOL.currency0, SAVINGS_POOL.currency1]);
    const approvals = sent.filter((entry) => entry.kind === "approve").map((entry) => ({ ...entry, args: encoded.get(entry.data)?.args }));
    expect(approvals).toHaveLength(5); // Curve + two ERC20 allowances + two expiring Permit2 allowances.
    expect(approvals[0].args).toEqual([ADDRESSES.CURVE_POOL, 50n * unit]);
    expect(approvals[2].args?.slice(0, 3)).toEqual([SAVINGS_POOL.currency0, SAVINGS_CONTRACTS.positionManager, 50n * unit]);
    expect(approvals[4].args?.slice(0, 3)).toEqual([SAVINGS_POOL.currency1, SAVINGS_CONTRACTS.positionManager, actualOutput]);
    expect(service.hasPendingDeposit()).toBe(false);
    expect(service.getLatestPosition()).toBe("42");
  });

  test("initializes an absent pool atomically at the peg before minting", async () => {
    const { service, state, sent } = harness();
    state.price = 0n;
    await service.deposit(depositAmount, progress);
    const plan = mintPlan(sent);
    expect(plan.calls).toHaveLength(2);
    expect(encoded.get(plan.calls[0])).toMatchObject({ kind: "initializePool", args: [SAVINGS_POOL, Q96] });
  });

  test("rejects disconnected, wrong-chain, mismatched accounts, poor balances and out-of-range pools before spending", async () => {
    for (
      const configure of [
        (state: ReturnType<typeof harness>["state"]) => {
          state.active = null;
        },
        (state: ReturnType<typeof harness>["state"]) => {
          state.chainId = 10;
        },
        (state: ReturnType<typeof harness>["state"]) => {
          state.walletAccount = otherAccount;
        },
        (state: ReturnType<typeof harness>["state"]) => {
          state.balance = 1n;
        },
        (state: ReturnType<typeof harness>["state"]) => {
          state.price = SQRT_UPPER;
        },
      ]
    ) {
      const { service, state, sent } = harness();
      configure(state);
      await expect(service.deposit(depositAmount, progress)).rejects.toThrow();
      expect(sent).toHaveLength(0);
    }
  });

  test("resumes minting after rejection or reload without swapping twice", async () => {
    const { service, state, sent, storage, wallet } = harness();
    state.failSend = "multicall";
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("User rejected");
    expect(service.hasPendingDeposit()).toBe(true);
    state.failSend = "";
    const reloaded = new SavingsService(wallet, storage);
    await reloaded.deposit(0n, progress);
    expect(sent.filter((entry) => entry.kind === "exchange")).toHaveLength(1);
    expect(reloaded.hasPendingDeposit()).toBe(false);
  });

  test("reconciles unknown swap and mint receipts without resubmitting a transaction", async () => {
    for (const kind of ["exchange", "multicall"]) {
      const { service, state, sent } = harness();
      state.timeout = kind;
      await expect(service.deposit(depositAmount, progress)).rejects.toThrow("Receipt unavailable");
      expect(service.hasSubmittedTransaction()).toBe(true);
      expect(() => service.cancelPendingDeposit()).toThrow("Resume");
      // Even a now-out-of-range pool must not prevent reconciling a confirmed mint.
      if (kind === "multicall") state.price = SQRT_UPPER;
      await service.deposit(0n, progress);
      expect(sent.filter((entry) => entry.kind === "exchange")).toHaveLength(1);
      expect(sent.filter((entry) => entry.kind === "multicall")).toHaveLength(1);
      expect(service.hasSubmittedTransaction()).toBe(false);
    }
  });

  test("never treats reverted receipts as deposits and safely retries a reverted mint", async () => {
    const { service, state, sent } = harness();
    state.revert = "exchange";
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("reverted");
    expect(service.hasPendingDeposit()).toBe(false);
    expect(sent.some((entry) => entry.kind === "multicall")).toBe(false);
    state.revert = "multicall";
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("reverted");
    expect(service.hasPendingDeposit()).toBe(true);
    expect(service.hasSubmittedTransaction()).toBe(false);
    state.revert = "";
    await service.deposit(0n, progress);
    expect(sent.filter((entry) => entry.kind === "exchange")).toHaveLength(2);
  });

  test("stops on a wallet switch between confirmed steps and retains the original account's pending funds", async () => {
    const { service, state, sent } = harness();
    state.onReceipt = (kind) => {
      if (kind === "exchange") state.active = otherAccount;
    };
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("Wallet changed");
    expect(sent.some((entry) => entry.kind === "multicall")).toBe(false);
    expect(service.hasPendingDeposit()).toBe(false); // The new account has no pending deposit.
    state.active = account;
    expect(service.hasPendingDeposit()).toBe(true);
    service.cancelPendingDeposit();
    expect(service.hasPendingDeposit()).toBe(false);
  });

  test("rejects concurrent operations rather than signing duplicate swaps", async () => {
    const { service, sent } = harness();
    const first = service.deposit(depositAmount, progress);
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("already in progress");
    await first;
    expect(sent.filter((entry) => entry.kind === "exchange")).toHaveLength(1);
  });

  test("does not count cancelled replacement transactions as successful swaps or mints", async () => {
    for (const kind of ["exchange", "multicall"]) {
      const { service, state } = harness();
      state.replacement = kind;
      await expect(service.deposit(depositAmount, progress)).rejects.toThrow("cancelled");
      expect(service.hasSubmittedTransaction()).toBe(false);
      expect(service.hasPendingDeposit()).toBe(kind === "multicall");
      expect(service.getLatestPosition()).toBe("");
    }
  });

  test("requires the position NFT transfer before reporting a completed deposit", async () => {
    const { service, state, sent } = harness();
    state.omitMintTransfer = true;
    await expect(service.deposit(depositAmount, progress)).rejects.toThrow("mint could not be verified");
    expect(service.hasSubmittedTransaction()).toBe(true);
    state.omitMintTransfer = false;
    await service.deposit(0n, progress);
    expect(service.getLatestPosition()).toBe("42");
    expect(sent.filter((entry) => entry.kind === "multicall")).toHaveLength(1);
  });

  test("withdraws only owned strategy positions, with principal minima and wallet-directed fee collection", async () => {
    const { service, state, sent } = harness();
    state.owner = otherAccount;
    await expect(service.withdraw(42n, progress)).rejects.toThrow("does not own");
    state.owner = account;
    state.info = 0n;
    await expect(service.withdraw(42n, progress)).rejects.toThrow("not a savings");
    state.info = positionInfo;
    expect(sent).toHaveLength(0);
    await service.withdraw(42n, progress);
    const modify = encoded.get(sent[0].data);
    const unlock = encoded.get(modify?.args?.[0] as string);
    expect(unlock?.values?.[0]).toBe("0x0311");
    const params = unlock?.values?.[1] as string[];
    const burn = encoded.get(params[0])?.values;
    expect(burn?.[0]).toBe(42n);
    expect(burn?.[1] as bigint).toBeGreaterThan(0n);
    expect(burn?.[2] as bigint).toBeGreaterThan(0n);
    expect(encoded.get(params[1])?.values).toEqual([SAVINGS_POOL.currency0, SAVINGS_POOL.currency1, account]);
  });
});
