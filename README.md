# UUSD DeFi Application

A decentralized stablecoin platform enabling users to mint and redeem UUSD (Ubiquity Dollar) tokens using various collateral types. Built with a modular TypeScript architecture for maintainability and scalability.

## Overview

UUSD is a decentralized stablecoin backed by multiple collateral types and governance tokens (UBQ). The platform provides:

- **Multi-Collateral Minting**: Create UUSD using various accepted collateral types
- **Flexible Redemption**: Redeem UUSD for underlying collateral assets
- **Dynamic Pricing**: Real-time calculations based on market conditions and collateral ratios
- **Governance Integration**: UBQ token participation in stability mechanisms
- **Web3 Wallet Support**: Seamless integration with MetaMask and other Web3 wallets

## Quick Start

### Prerequisites

- [Deno](https://deno.com/) 2.x
- Web3 wallet (MetaMask recommended)
- Ethereum mainnet access

### Installation

```bash
# Clone the repository
git clone <repository-url>
cd uusd.ubq.fi

# Install dependencies
deno install
```

### Development

```bash
# Start development server with hot reload
deno task build:watch & deno task serve:dev

# The app will be available at http://localhost:3000
```

### Production Build

```bash
# Build optimized production bundle
deno task build

# Serve production build
deno task serve
```

## Development Scripts

```bash
# Development with hot reload
deno task build:watch & deno task serve:dev

# Production build
deno task build

# Watch mode for development
deno task build:watch

# Start local server
deno task serve

# Development server
deno task serve:dev

# Diamond contract utility
bun run diamond
```

## Savings Account

The **Savings Account** view accepts a single LUSD amount on Ethereum mainnet.
It swaps half through the existing Curve UUSD/LUSD pool, then creates a
wallet-owned Uniswap v4 position with a 0.01% fee and tick spacing 1. Ticks −1
and 1 approximate the target 0.9999–1.0001 LUSD per UUSD range (both tokens have
18 decimals). If the pool is not initialized, initialization at the peg and
minting occur in one PositionManager multicall. An existing out-of-range pool
is rejected before swapping. Unused tokens remain in the wallet.

The integration uses the mainnet PositionManager, StateView and canonical
Permit2 addresses in `src/contracts/savings.ts`; it does not require a custom
custodial vault. Each deposit mints a separate position NFT to the connected
account. **Withdraw liquidity + fees** verifies ownership and the strategy,
then burns the selected position and returns both LUSD and UUSD, including
accrued fees, to that account. It does not automatically convert withdrawals
back to LUSD. The latest position ID is saved per account on this browser;
retain earlier IDs from the confirmed transactions to withdraw older positions.

Approvals, the swap and liquidity mint require separate wallet confirmations
and gas. ERC20/Permit2 approvals are limited to the step's token budget;
Permit2 permissions expire after 20 minutes. Swaps and liquidity operations
use 0.5% slippage protection and are simulated before signing. Successful
receipts, not transaction submission alone, determine completion. A confirmed
swap is persisted as a pending deposit so a rejected mint can be resumed
without another swap. Submitted swap/mint hashes are also persisted so an
interrupted receipt request can be reconciled without resubmitting. Once no
transaction is awaiting confirmation, **Keep remaining tokens in wallet**
dismisses the pending deposit without transferring any funds. Do not clear
browser storage or start another deposit in another tab during this multi-step
flow; its recovery record is local to this browser.

APR is deliberately shown as unavailable rather than advertising the issue's
hypothetical return. Concentrated liquidity alone does not multiply pool fee
revenue. Returns depend on real trading volume, active liquidity, time in range
and costs; a newly initialized pool may have no volume. Out-of-range positions
earn no swap fees. There is no automatic rebalancing, returns are not guaranteed,
and this is not an insured bank account.

Run the offline navigation, math and RPC-mocked transaction tests with:

```bash
bun test ./tools/test-savings-account.test.ts ./tools/test-savings-strategy.test.ts
```

These tests do not contact Ethereum or verify a live transaction. A funded
mainnet integration check is still required before treating the strategy as
production-validated.
