import { type Address, encodeAbiParameters, encodeFunctionData, erc20Abi, type Hash, type Hex, keccak256, parseEventLogs, type TransactionReceipt } from "viem";
import type { WalletService } from "./wallet-service.ts";
import { ADDRESSES } from "../contracts/constants.ts";
import {
  PERMIT2_ABI,
  POOL_KEY_COMPONENTS,
  POSITION_MANAGER_ABI,
  SAVINGS_CONTRACTS,
  SAVINGS_CURVE_ABI,
  SAVINGS_POOL,
  STATE_VIEW_ABI,
} from "../contracts/savings.ts";
import { assertInRange, minimumAmount, Q96, savingsLiquidity, savingsPositionTicks, savingsPrincipal, validateSavingsAmount } from "../utils/savings-utils.ts";

interface PendingDeposit {
  amount0: bigint;
  amount1: bigint;
  swapHash?: Hash;
  mintHash?: Hash;
}

export interface SavingsResult {
  hash: Hash;
  tokenId?: bigint;
}

export type SavingsProgress = (message: string) => void;

/** Non-custodial savings: the account owns the v4 position NFT and all unspent tokens. */
export class SavingsService {
  private _isBusy = false;
  private readonly _poolId = keccak256(encodeAbiParameters([{ type: "tuple", components: POOL_KEY_COMPONENTS }], [SAVINGS_POOL]));

  constructor(
    private _walletService: WalletService,
    private _storage: Pick<Storage, "getItem" | "setItem" | "removeItem"> = localStorage
  ) {}

  hasPendingDeposit(): boolean {
    const account = this._walletService.getAccount();
    return !!account && !!this._pending(account);
  }

  hasSubmittedTransaction(): boolean {
    const account = this._walletService.getAccount();
    const pending = account ? this._pending(account) : null;
    return !!(pending?.swapHash || pending?.mintHash);
  }

  getLatestPosition(): string {
    const account = this._walletService.getAccount();
    return account ? this._storage.getItem(this._key(account, "position")) || "" : "";
  }

  cancelPendingDeposit(): void {
    if (this._isBusy) throw new Error("Wait for the current savings transaction to finish.");
    if (this.hasSubmittedTransaction()) throw new Error("Resume to confirm the submitted transaction before dismissing it.");
    const account = this._walletService.getAccount();
    if (account) this._storage.removeItem(this._key(account, "pending"));
  }

  deposit(amount: bigint, progress: SavingsProgress): Promise<SavingsResult> {
    return this._run(async (account) => {
      let pending = this._pending(account);
      if (pending?.mintHash) return this._finishMint(await this._receipt(pending.mintHash, account), account);
      if (pending?.swapHash) pending = this._finishSwap(await this._receipt(pending.swapHash, account), pending, account);
      const initialPrice = await this._price();
      assertInRange(initialPrice || Q96);
      if (!pending) {
        validateSavingsAmount(amount);
        if ((await this._balance(SAVINGS_POOL.currency0, account)) < amount) throw new Error("Insufficient LUSD balance.");
        const swapAmount = amount / 2n;
        const quote = await this._walletService.getPublicClient().readContract({
          address: ADDRESSES.CURVE_POOL,
          abi: SAVINGS_CURVE_ABI,
          functionName: "get_dy",
          args: [0n, 1n, swapAmount],
        });
        const minOutput = minimumAmount(quote);
        if (minOutput === 0n) throw new Error("No usable Curve quote is available.");
        await this._approve(SAVINGS_POOL.currency0, ADDRESSES.CURVE_POOL, swapAmount, account, progress);
        progress("Swap half the LUSD to UUSD (0.5% maximum slippage). Confirm in your wallet.");
        const planned = { amount0: amount - swapAmount, amount1: minOutput };
        const receipt = await this._send(
          ADDRESSES.CURVE_POOL,
          encodeFunctionData({ abi: SAVINGS_CURVE_ABI, functionName: "exchange", args: [0n, 1n, swapAmount, minOutput] }),
          account,
          (hash) => this._save(account, { ...planned, swapHash: hash })
        );
        pending = this._finishSwap(receipt, planned, account);
      }
      // Retrying after an approval/mint failure resumes here without swapping again.
      for (const [token, budget] of [[SAVINGS_POOL.currency0, pending.amount0], [SAVINGS_POOL.currency1, pending.amount1]] as const) {
        if ((await this._balance(token, account)) < budget) {
          throw new Error("Insufficient tokens to resume. Keep the remaining tokens in your wallet or restore the balance.");
        }
        await this._approve(token, SAVINGS_CONTRACTS.permit2, budget, account, progress);
        const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
        const [allowance, expiration] = await this._walletService.getPublicClient().readContract({
          address: SAVINGS_CONTRACTS.permit2,
          abi: PERMIT2_ABI,
          functionName: "allowance",
          args: [account, token, SAVINGS_CONTRACTS.positionManager],
        });
        if (allowance < budget || expiration < Number(deadline)) {
          progress("Authorize the exact token budget for the savings position (expires in 20 minutes).");
          await this._send(
            SAVINGS_CONTRACTS.permit2,
            encodeFunctionData({ abi: PERMIT2_ABI, functionName: "approve", args: [token, SAVINGS_CONTRACTS.positionManager, budget, Number(deadline)] }),
            account
          );
        }
      }
      return this._mint(pending, account, progress);
    });
  }

  withdraw(tokenId: bigint, progress: SavingsProgress): Promise<SavingsResult> {
    return this._run(async (account) => {
      const client = this._walletService.getPublicClient();
      const position = { address: SAVINGS_CONTRACTS.positionManager, abi: POSITION_MANAGER_ABI } as const;
      const owner = await client.readContract({ ...position, functionName: "ownerOf", args: [tokenId] });
      if (!sameAddress(owner, account)) throw new Error("This wallet does not own that savings position.");
      const [pool, info] = await client.readContract({ ...position, functionName: "getPoolAndPositionInfo", args: [tokenId] });
      const [lower, upper] = savingsPositionTicks(info);
      if (
        !sameAddress(pool.currency0, SAVINGS_POOL.currency0) ||
        !sameAddress(pool.currency1, SAVINGS_POOL.currency1) ||
        pool.fee !== SAVINGS_POOL.fee ||
        pool.tickSpacing !== 1 ||
        !sameAddress(pool.hooks, SAVINGS_POOL.hooks) ||
        lower !== -1 ||
        upper !== 1
      ) {
        throw new Error("This is not a savings strategy position.");
      }
      const liquidity = await client.readContract({ ...position, functionName: "getPositionLiquidity", args: [tokenId] });
      const [amount0, amount1] = savingsPrincipal(liquidity, await this._price());
      const burn = encodeAbiParameters(
        [{ type: "uint256" }, { type: "uint128" }, { type: "uint128" }, { type: "bytes" }],
        [tokenId, minimumAmount(amount0), minimumAmount(amount1), "0x"]
      );
      const take = encodeAbiParameters([{ type: "address" }, { type: "address" }, { type: "address" }], [pool.currency0, pool.currency1, account]);
      progress("Withdraw liquidity and accrued fees as LUSD + UUSD. Confirm in your wallet.");
      const receipt = await this._send(SAVINGS_CONTRACTS.positionManager, this._modify("0x0311", [burn, take]), account);
      if (this._storage.getItem(this._key(account, "position")) === tokenId.toString()) this._storage.removeItem(this._key(account, "position"));
      return { hash: receipt.transactionHash };
    });
  }

  private async _mint(pending: PendingDeposit, account: Address, progress: SavingsProgress): Promise<SavingsResult> {
    const price = await this._price();
    const liquidity = savingsLiquidity(pending.amount0, pending.amount1, price || Q96);
    // v4-periphery Actions.MINT_POSITION (0x02) followed by SETTLE_PAIR (0x0d).
    const mint = encodeAbiParameters(
      [
        { type: "tuple", components: POOL_KEY_COMPONENTS },
        { type: "int24" },
        { type: "int24" },
        { type: "uint256" },
        { type: "uint128" },
        { type: "uint128" },
        { type: "address" },
        { type: "bytes" },
      ],
      [SAVINGS_POOL, -1, 1, liquidity, pending.amount0, pending.amount1, account, "0x"]
    );
    const settle = encodeAbiParameters([{ type: "address" }, { type: "address" }], [SAVINGS_POOL.currency0, SAVINGS_POOL.currency1]);
    const calls: Hex[] = [];
    if (price === 0n) {
      // Initialization and minting are atomic; no custom vault deployment is needed.
      calls.push(encodeFunctionData({ abi: POSITION_MANAGER_ABI, functionName: "initializePool", args: [SAVINGS_POOL, Q96] }));
    }
    calls.push(this._modify("0x020d", [mint, settle]));
    progress("Deposit into the narrow-range Uniswap v4 position. Confirm in your wallet.");
    const receipt = await this._send(
      SAVINGS_CONTRACTS.positionManager,
      encodeFunctionData({ abi: POSITION_MANAGER_ABI, functionName: "multicall", args: [calls] }),
      account,
      (hash) => this._save(account, { ...pending, mintHash: hash })
    );
    return this._finishMint(receipt, account);
  }

  private _finishSwap(receipt: TransactionReceipt, planned: PendingDeposit, account: Address): PendingDeposit {
    // Use confirmed transfers, never a post-swap quote or the wallet's pre-existing UUSD.
    const output = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
      .filter((log) => sameAddress(log.address, SAVINGS_POOL.currency1) && sameAddress(log.args.to, account))
      .reduce((total, log) => total + log.args.value, 0n);
    if (output < planned.amount1) throw new Error("Swap output could not be verified. Check the confirmed transaction before retrying.");
    const pending = { amount0: planned.amount0, amount1: output };
    this._save(account, pending);
    return pending;
  }

  private _finishMint(receipt: TransactionReceipt, account: Address): SavingsResult {
    const transfer = parseEventLogs({ abi: POSITION_MANAGER_ABI, eventName: "Transfer", logs: receipt.logs }).find(
      (log) =>
        sameAddress(log.address, SAVINGS_CONTRACTS.positionManager) && sameAddress(log.args.from, SAVINGS_POOL.hooks) && sameAddress(log.args.to, account)
    );
    if (!transfer) throw new Error("The position mint could not be verified. Resume to check the confirmed transaction.");
    const tokenId = transfer.args.tokenId;
    this._storage.setItem(this._key(account, "position"), tokenId.toString());
    this._storage.removeItem(this._key(account, "pending"));
    return { hash: receipt.transactionHash, tokenId };
  }

  private _modify(actions: Hex, params: readonly Hex[]): Hex {
    const unlockData = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, params]);
    return encodeFunctionData({
      abi: POSITION_MANAGER_ABI,
      functionName: "modifyLiquidities",
      args: [unlockData, BigInt(Math.floor(Date.now() / 1000) + 1200)],
    });
  }

  private async _price(): Promise<bigint> {
    const [price] = await this._walletService.getPublicClient().readContract({
      address: SAVINGS_CONTRACTS.stateView,
      abi: STATE_VIEW_ABI,
      functionName: "getSlot0",
      args: [this._poolId],
    });
    return price;
  }

  private _balance(token: Address, account: Address): Promise<bigint> {
    return this._walletService.getPublicClient().readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account] });
  }

  private async _approve(token: Address, spender: Address, amount: bigint, account: Address, progress: SavingsProgress): Promise<void> {
    const allowance = await this._walletService.getPublicClient().readContract({
      address: token,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, spender],
    });
    if (allowance >= amount) return;
    progress("Approve only the tokens needed for this step. Confirm in your wallet.");
    await this._send(token, encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] }), account);
  }

  private async _assertAccount(account: Address): Promise<void> {
    if (!sameAddress(this._walletService.getAccount() || "", account)) throw new Error("Wallet changed. Reconnect the original account to resume.");
    const wallet = this._walletService.getWalletClient();
    if ((await wallet.getChainId()) !== 1) throw new Error("Switch your wallet to Ethereum mainnet.");
    const [active] = await wallet.getAddresses();
    if (!active || !sameAddress(active, account)) throw new Error("Wallet account changed. Reconnect the original account to resume.");
  }

  private async _send(to: Address, data: Hex, account: Address, onSubmitted?: (hash: Hash) => void) {
    await this._assertAccount(account);
    const client = this._walletService.getPublicClient();
    await client.call({ account, to, data }); // Simulate before asking for a signature.
    await this._assertAccount(account);
    const hash = await this._walletService.getWalletClient().sendTransaction({ account, chain: this._walletService.getChain(), to, data });
    onSubmitted?.(hash);
    return this._receipt(hash, account);
  }

  private async _receipt(hash: Hash, account: Address): Promise<TransactionReceipt> {
    let currentHash = hash;
    let isCancelled = false;
    const receipt = await this._walletService.getPublicClient().waitForTransactionReceipt({
      hash,
      onReplaced: ({ reason, transaction }) => {
        isCancelled = isCancelled || reason !== "repriced";
        const pending = this._pending(account);
        if (pending) {
          if (pending.swapHash === currentHash) pending.swapHash = transaction.hash;
          if (pending.mintHash === currentHash) pending.mintHash = transaction.hash;
          this._save(account, pending);
        }
        currentHash = transaction.hash;
      },
    });
    if (receipt.status !== "success" || isCancelled) throw new SavingsRevert(currentHash);
    return receipt;
  }

  private async _run(operation: (account: Address) => Promise<SavingsResult>): Promise<SavingsResult> {
    if (this._isBusy) throw new Error("A savings transaction is already in progress.");
    const account = this._walletService.getAccount();
    if (!account) throw new Error("Connect your wallet before using savings.");
    this._isBusy = true;
    try {
      await this._assertAccount(account);
      return await operation(account);
    } catch (error) {
      // Reverted transactions are safe to retry; unknown/pending receipts are not resubmitted.
      if (error instanceof SavingsRevert) {
        const pending = this._pending(account);
        if (pending?.swapHash === error.hash) this._storage.removeItem(this._key(account, "pending"));
        if (pending?.mintHash === error.hash) {
          delete pending.mintHash;
          this._save(account, pending);
        }
      }
      throw error;
    } finally {
      this._isBusy = false;
    }
  }

  private _key(account: Address, kind: string): string {
    return `uusd:savings:1:${account.toLowerCase()}:${kind}`;
  }

  private _pending(account: Address): PendingDeposit | null {
    const saved = this._storage.getItem(this._key(account, "pending"));
    if (!saved) return null;
    const values = JSON.parse(saved) as { amount0: string; amount1: string; swapHash?: Hash; mintHash?: Hash };
    const pending: PendingDeposit = { amount0: BigInt(values.amount0), amount1: BigInt(values.amount1) };
    validateSavingsAmount(pending.amount0 + pending.amount1);
    if (pending.amount0 <= 0n || pending.amount1 <= 0n) throw new Error("Invalid pending deposit.");
    if (values.swapHash) pending.swapHash = values.swapHash;
    if (values.mintHash) pending.mintHash = values.mintHash;
    return pending;
  }

  private _save(account: Address, pending: PendingDeposit): void {
    this._storage.setItem(
      this._key(account, "pending"),
      JSON.stringify({
        amount0: pending.amount0.toString(),
        amount1: pending.amount1.toString(),
        swapHash: pending.swapHash,
        mintHash: pending.mintHash,
      })
    );
  }
}

class SavingsRevert extends Error {
  constructor(readonly hash: Hash) {
    super(`Savings transaction reverted or was cancelled: ${hash}`);
  }
}

function sameAddress(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}
