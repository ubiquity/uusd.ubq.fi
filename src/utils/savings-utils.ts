// Both currencies use 18 decimals. Tick spacing 1 is required for this range.
export const Q96 = 1n << 96n;
export const SQRT_LOWER = 79224201403219477170569942574n; // TickMath.getSqrtPriceAtTick(-1)
export const SQRT_UPPER = 79232123823359799118286999568n; // TickMath.getSqrtPriceAtTick(1)
export const MAX_SAVINGS_AMOUNT = (1n << 128n) - 1n;
export const SLIPPAGE_BPS = 50n;

export function parseSavingsAmount(value: string): bigint {
  if (!/^\d+(\.\d{1,18})?$/.test(value.trim())) {
    throw new Error("Enter a positive LUSD amount with at most 18 decimal places.");
  }
  const [whole, fraction = ""] = value.trim().split(".");
  const amount = BigInt(whole) * 10n ** 18n + BigInt(fraction.padEnd(18, "0"));
  validateSavingsAmount(amount);
  return amount;
}

export function validateSavingsAmount(amount: bigint): void {
  if (amount < 2n || amount > MAX_SAVINGS_AMOUNT) {
    throw new Error("Deposit amount is too small or exceeds the strategy limit.");
  }
}

export function minimumAmount(amount: bigint): bigint {
  return (amount * (10000n - SLIPPAGE_BPS)) / 10000n;
}

export function assertInRange(sqrtPrice: bigint): void {
  if (sqrtPrice <= SQRT_LOWER || sqrtPrice >= SQRT_UPPER) {
    throw new Error("The savings pool is out of range. No deposit was made; try again when the peg returns.");
  }
}

export function savingsLiquidity(amount0: bigint, amount1: bigint, sqrtPrice: bigint): bigint {
  assertInRange(sqrtPrice);
  const liquidity0 = (amount0 * ((sqrtPrice * SQRT_UPPER) / Q96)) / (SQRT_UPPER - sqrtPrice);
  const liquidity1 = (amount1 * Q96) / (sqrtPrice - SQRT_LOWER);
  const liquidity = minimumAmount(liquidity0 < liquidity1 ? liquidity0 : liquidity1);
  if (liquidity === 0n || liquidity > MAX_SAVINGS_AMOUNT) {
    throw new Error("Amount cannot be represented as savings liquidity.");
  }
  return liquidity;
}

export function savingsPrincipal(liquidity: bigint, sqrtPrice: bigint): readonly [bigint, bigint] {
  const price = sqrtPrice < SQRT_LOWER ? SQRT_LOWER : sqrtPrice > SQRT_UPPER ? SQRT_UPPER : sqrtPrice;
  return [(((liquidity << 96n) * (SQRT_UPPER - price)) / SQRT_UPPER) / price, (liquidity * (price - SQRT_LOWER)) / Q96];
}

export function savingsPositionTicks(info: bigint): readonly [number, number] {
  return [Number(BigInt.asIntN(24, info >> 8n)), Number(BigInt.asIntN(24, info >> 32n))];
}
