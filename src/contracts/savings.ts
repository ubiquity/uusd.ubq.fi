import { type Address, parseAbi } from "viem";
import { ADDRESSES, LUSD_COLLATERAL } from "./constants.ts";

// Ethereum mainnet deployments: Uniswap v4 periphery and canonical Permit2.
export const SAVINGS_CONTRACTS = {
  positionManager: "0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e" as Address,
  stateView: "0x7ffe42c4a5deea5b0fec41c94c136cf115597227" as Address,
  permit2: "0x000000000022d473030f116ddee9f6b43ac78ba3" as Address,
} as const;

// Pool currencies must be address-sorted (LUSD < UUSD), not symbol-sorted.
export const SAVINGS_POOL = {
  currency0: LUSD_COLLATERAL.address,
  currency1: ADDRESSES.DOLLAR,
  fee: 100, // Hundredths of a basis point: 0.01%.
  tickSpacing: 1,
  hooks: "0x0000000000000000000000000000000000000000" as Address,
} as const;

export const POOL_KEY_COMPONENTS = [
  { name: "currency0", type: "address" },
  { name: "currency1", type: "address" },
  { name: "fee", type: "uint24" },
  { name: "tickSpacing", type: "int24" },
  { name: "hooks", type: "address" },
] as const;

export const POSITION_MANAGER_ABI = parseAbi([
  "struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }",
  "function initializePool(PoolKey key, uint160 sqrtPriceX96) payable returns (int24)",
  "function modifyLiquidities(bytes unlockData, uint256 deadline) payable",
  "function multicall(bytes[] data) payable returns (bytes[] results)",
  "function ownerOf(uint256 tokenId) view returns (address)",
  "function getPoolAndPositionInfo(uint256 tokenId) view returns (PoolKey poolKey, uint256 info)",
  "function getPositionLiquidity(uint256 tokenId) view returns (uint128 liquidity)",
  "event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)",
]);

export const STATE_VIEW_ABI = parseAbi(["function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)"]);
export const PERMIT2_ABI = parseAbi([
  "function allowance(address owner, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
]);
export const SAVINGS_CURVE_ABI = parseAbi([
  "function get_dy(int128 i, int128 j, uint256 dx) view returns (uint256)",
  "function exchange(int128 i, int128 j, uint256 dx, uint256 min_dy) returns (uint256)",
]);
