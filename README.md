# Uniswap Token Swapping Bot

This project contains automated token swapping scripts for Uniswap V3 on Base network. The scripts provide different functionalities for testing pool liquidity, generating trading volume, and executing token swaps. Its focused on the ETH/UP and ETH/USDC pairs on base L2 but that can easily be changed to whatever token pair, pool, and network of choice.

## Scripts Overview

### 1. **Main Automated Swapping Bot** (`index.ts`)
**Purpose**: Automated token swapping bot that repeatedly cycles between WETH and UP tokens
- **Functionality**: 
  - Swaps 0.002 ETH worth of WETH → UP tokens
  - Immediately swaps received UP tokens back to WETH
  - Repeats this cycle 5 times per iteration
  - Runs continuously with 5-minute intervals between iterations
- **Use Cases**:
  - Test pool liquidity and trading volume
  - Simulate frequent trading activity
  - Potentially capture small price movements through repeated swaps
  - Generate consistent trading volume for analysis
- **Target Pool**: WETH/UP (`0x9EF81F4E2F2f15Ff1c0C3f8c9ECc636580025242`)

### 2. **Simple One-Time Swap** (`swap-basic.ts`)
**Purpose**: Execute a single WETH to UP token swap
- **Functionality**: 
  - Performs one-time swap of 0.001 ETH worth of WETH for UP tokens
  - No automated cycling or repetition
- **Use Cases**:
  - Testing swap functionality
  - Single transaction execution
  - Quick token acquisition

### 3. **ETH to USDC Converter** (`eth-to-usdc.ts`)
**Purpose**: Convert ETH to USDC stablecoin
- **Functionality**:
  - Swaps 0.001 ETH to USDC
  - Comprehensive logging and error handling
  - Detailed step-by-step execution tracking
- **Use Cases**:
  - Convert ETH to stablecoin
  - Test ETH/USDC pool liquidity
  - Single conversion transactions
- **Target Pool**: ETH/USDC (`0xd0b53D9277642d899DF5C87A3966A349A798F224`)

## Setup

### Prerequisites
- Node.js and Yarn installed
- Base network RPC URL
- Private key with ETH for gas and swapping

### Installation
```bash
# Install dependencies
yarn
```

### Environment Variables
```bash
# Set your private key (keep this secure!)
export PKEY=<your private key>

# Set Base network RPC URL
export RPC_URL=<Base RPC URL>
```

## Usage

### Run the Main Automated Swapping Bot
```bash
yarn start
```
This runs the automated WETH ↔ UP swapping bot that cycles continuously.

### Run ETH to USDC Converter
```bash
yarn eth-to-usdc
```
This performs a single ETH to USDC conversion.

### Run Simple Swap (Manual)
```bash
tsx swap-basic.ts
```
This executes a single WETH to UP token swap.

## Configuration

### Main Bot Settings (`index.ts`)
You can modify these constants at the top of the file:
- `ETH_AMOUNT_TO_SWAP`: Amount of ETH to use for each swap (default: "0.002")
- `SWAP_CYCLES`: Number of WETH → UP → WETH cycles per iteration (default: 5)
- `REPEAT_INTERVAL_MINUTES`: Minutes between iterations (default: 5)

### Slippage and Deadlines
- **Slippage**: 0.5% (50 basis points)
- **Deadline**: 2-5 minutes depending on script

## Network Information

- **Network**: Base (Chain ID: 8453)
- **WETH Address**: `0x4200000000000000000000000000000000000006`
- **USDC Address**: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- **Swap Router**: `0x2626664c2603336E57B271c5C0b26F421741e481`
- **Quoter**: `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a`

## Important Notes

⚠️ **Risk Warning**: These scripts involve automated token swapping with real funds. Always:
- Test with small amounts first
- Monitor gas costs and network conditions
- Understand that repeated swapping may result in losses due to fees and slippage
- Ensure you have sufficient ETH for gas fees

🔧 **Technical Notes**:
- Scripts automatically wrap ETH to WETH when needed
- Token approvals are handled automatically
- All transactions include slippage protection
- Comprehensive error handling and logging included

## Dependencies

- `@uniswap/sdk-core`: Uniswap SDK core functionality
- `@uniswap/v3-sdk`: Uniswap V3 SDK
- `ethers`: Ethereum library for blockchain interaction
- `tsx`: TypeScript execution environment

## 🚀 Fork & Experiment

Have fun plaing around with this and feel free to:

- **Fork this repository** and modify the scripts to suit your needs
- **Experiment with different token pairs** by changing the pool addresses
- **Adjust swap amounts and timing** to test various strategies
- **Add new features** like:
  - Price monitoring and conditional swapping
  - Multi-token portfolio management
  - Integration with other DeFi protocols
  - Custom slippage and deadline logic
  - Gas optimization techniques
- **Try different networks** by updating the contract addresses and RPC URLs
- **Build upon the existing patterns** to create more sophisticated automation

### Ideas to Explore:
- **Arbitrage bots** that monitor price differences across pools
- **Liquidity provision tools** that automatically manage LP positions
- **Portfolio rebalancing** scripts that maintain target token allocations
- **MEV protection** strategies for large swaps
- **Cross-chain bridging** automation
- **Yield farming** position management
