import { CurrencyAmount, Percent, Token, TradeType } from "@uniswap/sdk-core";
import { Pool, Route, Trade, SwapRouter } from "@uniswap/v3-sdk";
import { ethers } from "ethers";
import IUniswapV3PoolABI from "@uniswap/v3-core/artifacts/contracts/interfaces/IUniswapV3Pool.sol/IUniswapV3Pool.json";
import QUOTER_ABI from "./ABI/quoter.ts";
import SWAP_ROUTER_ABI from "./ABI/swapRouter2.ts";

// User Settings
const ETH_AMOUNT_TO_SWAP = "0.002"; // Amount of ETH to use for swapping
const SWAP_CYCLES = 5; // Number of times to swap WETH -> UP -> WETH in one iteration
const REPEAT_INTERVAL_MINUTES = 5; // Interval in minutes to repeat the entire process

const provider = new ethers.JsonRpcProvider(process.env.RPC_URL!);
const wallet = new ethers.Wallet(process.env.PKEY!, provider);

const POOL_ADDRESS = "0x9EF81F4E2F2f15Ff1c0C3f8c9ECc636580025242"; // WETH/UP Pool
const QUOTER_ADDRESS = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a";
const SWAP_ROUTER_ADDRESS = "0x2626664c2603336E57B271c5C0b26F421741e481";

const SLIPPAGE = new Percent(50, 10_000); // 0.5%
const DEADLINE_DELAY = 60 * 2; // 2 minutes

let WETH_TOKEN: Token;
let UP_TOKEN: Token;

// Util function to build @uniswap/v3-sdk Pool object from an address
async function getPool(address: string) {
  console.log("Fetching pool details...");
  const poolContract = new ethers.Contract(
    address,
    IUniswapV3PoolABI.abi,
    provider
  );

  const [token0Addr, token1Addr, fee, liquidity, slot0] = await Promise.all([
    poolContract.token0(),
    poolContract.token1(),
    poolContract.fee(),
    poolContract.liquidity(),
    poolContract.slot0(),
  ]);

  const token0 = await getToken(token0Addr);
  const token1 = await getToken(token1Addr);

  // Assign to global WETH_TOKEN and UP_TOKEN based on their addresses from the pool
  // Assuming token0 is WETH and token1 is UP based on common pool configurations.
  // IMPORTANT: Verify this assumption or add logic to dynamically determine which token is which.
  // For this example, we'll hardcode based on known WETH address on Base if available, or assume order.
  // Base WETH address: 0x4200000000000000000000000000000000000006
  if (
    token0.address.toLowerCase() ===
    "0x4200000000000000000000000000000000000006"
  ) {
    WETH_TOKEN = token0;
    UP_TOKEN = token1;
  } else if (
    token1.address.toLowerCase() ===
    "0x4200000000000000000000000000000000000006"
  ) {
    WETH_TOKEN = token1;
    UP_TOKEN = token0;
  } else {
    // Fallback if WETH address is not the standard one or if we need to be more robust
    // This assumes WETH is token0 if not identifiable. This might be incorrect.
    console.warn(
      "Could not definitively identify WETH and UP tokens by address. Assuming token0 is WETH and token1 is UP. Please verify."
    );
    WETH_TOKEN = token0; // MODIFY IF THIS ASSUMPTION IS WRONG FOR YOUR POOL
    UP_TOKEN = token1; // MODIFY IF THIS ASSUMPTION IS WRONG FOR YOUR POOL
  }
  console.log(`Identified WETH: ${WETH_TOKEN.symbol} (${WETH_TOKEN.address})`);
  console.log(`Identified UP: ${UP_TOKEN.symbol} (${UP_TOKEN.address})`);

  return new Pool(
    token0, // The order here matters for the Pool constructor based on the pool's token0/token1
    token1,
    Number(fee),
    slot0[0].toString(),
    liquidity.toString(),
    Number(slot0[1])
  );
}

// Util function to build @uniswap/sdk-core object from an address
async function getToken(address: string): Promise<Token> {
  // Check if we've already fetched this token
  if (WETH_TOKEN && WETH_TOKEN.address.toLowerCase() === address.toLowerCase())
    return WETH_TOKEN;
  if (UP_TOKEN && UP_TOKEN.address.toLowerCase() === address.toLowerCase())
    return UP_TOKEN;

  console.log(`Fetching token details for address: ${address}`);
  const contract = new ethers.Contract(
    address,
    [
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)", // Corrected to uint8 as per ERC20 standard
      "function name() view returns (string)",
    ],
    provider
  );
  const [symbol, decimals, name] = await Promise.all([
    contract.symbol(),
    contract.decimals(),
    contract.name(),
  ]);
  console.log(`Token: ${name} (${symbol}), Decimals: ${decimals}`);
  // Assuming chainId for Base mainnet is 8453, adjust if using a different network
  // For local testing or other networks, you might need a different chainId
  const chainId = (await provider.getNetwork()).chainId;
  return new Token(Number(chainId), address, Number(decimals), symbol, name);
}

// Util function to get a quote for a swap
async function getQuote(
  amountIn: bigint,
  tokenIn: Token,
  tokenOut: Token,
  fee: number
): Promise<bigint> {
  console.log(
    `Fetching quote for ${ethers.formatUnits(amountIn, tokenIn.decimals)} ${
      tokenIn.symbol
    } -> ${tokenOut.symbol}`
  );
  const contract = new ethers.Contract(QUOTER_ADDRESS, QUOTER_ABI, provider);

  const quoteParam = {
    tokenIn: tokenIn.address,
    tokenOut: tokenOut.address,
    fee,
    amountIn,
    amount: "0",
    sqrtPriceLimitX96: 0,
  };

  try {
    const quote = await contract.quoteExactInputSingle.staticCall(quoteParam);
    const amountOut = quote[0];
    console.log(
      `Quoted amount out: ${ethers.formatUnits(amountOut, tokenOut.decimals)} ${
        tokenOut.symbol
      }`
    );
    return amountOut;
  } catch (error) {
    console.error("Error getting quote:", error);
    throw error;
  }
}

// Generate swap from WETH to UP token transaction (following pattern from index_2.ts)
async function generateWethToUpSwapTxn(amount: string, pool: Pool) {
  console.log(`Generating WETH -> UP swap transaction for ${amount} WETH`);

  const swapRoute = new Route([pool], WETH_TOKEN, UP_TOKEN);
  const amountIn: bigint = ethers.parseUnits(amount, WETH_TOKEN.decimals);

  // Get amount for quote
  const amountOut: bigint = await getQuote(
    amountIn,
    WETH_TOKEN,
    UP_TOKEN,
    pool.fee
  );

  const wethContract = new ethers.Contract(
    WETH_TOKEN.address,
    [
      "function balanceOf(address) view returns (uint256)",
      "function allowance(address, address) view returns (uint256)",
      "function approve(address, uint256) external",
      "function deposit(uint256) payable external",
    ],
    wallet
  );

  // Check WETH balance
  let deposit;
  const balance = await wethContract.balanceOf(wallet.address);
  console.log(
    `Current WETH balance: ${ethers.formatUnits(balance, WETH_TOKEN.decimals)}`
  );

  if (balance < amountIn) {
    const amountToWrap = amountIn - balance;
    console.log(
      `Insufficient WETH. Wrapping ${ethers.formatUnits(
        amountToWrap,
        WETH_TOKEN.decimals
      )} ETH to WETH.`
    );
    deposit = {
      to: WETH_TOKEN.address,
      data: wethContract.interface.encodeFunctionData("deposit", [
        amountToWrap,
      ]),
      value: amountToWrap,
    };
  }

  // Check approval
  const approved = await wethContract.allowance(
    wallet.address,
    SWAP_ROUTER_ADDRESS
  );
  console.log(
    `Current WETH allowance for SwapRouter: ${ethers.formatUnits(
      approved,
      WETH_TOKEN.decimals
    )}`
  );

  let approval;
  if (approved < amountIn) {
    console.log(
      `Approving ${ethers.formatUnits(
        amountIn,
        WETH_TOKEN.decimals
      )} WETH for SwapRouter...`
    );
    approval = {
      to: WETH_TOKEN.address,
      data: wethContract.interface.encodeFunctionData("approve", [
        SWAP_ROUTER_ADDRESS,
        amountIn,
      ]),
    };
  }

  const uncheckedTrade = Trade.createUncheckedTrade({
    route: swapRoute,
    inputAmount: CurrencyAmount.fromRawAmount(WETH_TOKEN, amountIn.toString()),
    outputAmount: CurrencyAmount.fromRawAmount(UP_TOKEN, amountOut.toString()),
    tradeType: TradeType.EXACT_INPUT,
  });

  const { calldata: swapData, value: swapValue } =
    SwapRouter.swapCallParameters([uncheckedTrade], {
      slippageTolerance: SLIPPAGE,
      deadline: Math.floor(Date.now() / 1000) + DEADLINE_DELAY,
      recipient: await wallet.getAddress(),
    });

  const { args } = SwapRouter.INTERFACE.parseTransaction({
    value: swapValue,
    data: swapData,
  });

  const contract = new ethers.Contract(
    SWAP_ROUTER_ADDRESS,
    SWAP_ROUTER_ABI,
    wallet
  );
  const params = {
    tokenIn: args[0].tokenIn,
    tokenOut: args[0].tokenOut,
    fee: args[0].fee,
    recipient: args[0].recipient,
    deadline: args[0].deadline.toString(),
    amountIn: args[0].amountIn.toString(),
    amountOutMinimum: args[0].amountOutMinimum.toString(),
    sqrtPriceLimitX96: 0,
  };

  console.log("Swap parameters for WETH -> UP:", {
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn:
      ethers.formatUnits(params.amountIn, WETH_TOKEN.decimals) + " WETH",
    amountOutMinimum:
      ethers.formatUnits(params.amountOutMinimum, UP_TOKEN.decimals) + " UP",
  });

  const swap = {
    to: SWAP_ROUTER_ADDRESS,
    data: contract.interface.encodeFunctionData("exactInputSingle", [params]),
  };

  return {
    deposit,
    approval,
    swap,
    amountOut,
  };
}

// Generate swap from UP to WETH token transaction (following same pattern)
async function generateUpToWethSwapTxn(upAmount: bigint, pool: Pool) {
  console.log(
    `Generating UP -> WETH swap transaction for ${ethers.formatUnits(
      upAmount,
      UP_TOKEN.decimals
    )} UP`
  );

  const swapRoute = new Route([pool], UP_TOKEN, WETH_TOKEN);

  // Get amount for quote
  const amountOut: bigint = await getQuote(
    upAmount,
    UP_TOKEN,
    WETH_TOKEN,
    pool.fee
  );

  const upContract = new ethers.Contract(
    UP_TOKEN.address,
    [
      "function balanceOf(address) view returns (uint256)",
      "function allowance(address, address) view returns (uint256)",
      "function approve(address, uint256) external",
    ],
    wallet
  );

  // Check approval
  const approved = await upContract.allowance(
    wallet.address,
    SWAP_ROUTER_ADDRESS
  );
  console.log(
    `Current UP allowance for SwapRouter: ${ethers.formatUnits(
      approved,
      UP_TOKEN.decimals
    )}`
  );

  let approval;
  if (approved < upAmount) {
    console.log(
      `Approving ${ethers.formatUnits(
        upAmount,
        UP_TOKEN.decimals
      )} UP for SwapRouter...`
    );
    approval = {
      to: UP_TOKEN.address,
      data: upContract.interface.encodeFunctionData("approve", [
        SWAP_ROUTER_ADDRESS,
        upAmount,
      ]),
    };
  }

  const uncheckedTrade = Trade.createUncheckedTrade({
    route: swapRoute,
    inputAmount: CurrencyAmount.fromRawAmount(UP_TOKEN, upAmount.toString()),
    outputAmount: CurrencyAmount.fromRawAmount(
      WETH_TOKEN,
      amountOut.toString()
    ),
    tradeType: TradeType.EXACT_INPUT,
  });

  const { calldata: swapData, value: swapValue } =
    SwapRouter.swapCallParameters([uncheckedTrade], {
      slippageTolerance: SLIPPAGE,
      deadline: Math.floor(Date.now() / 1000) + DEADLINE_DELAY,
      recipient: await wallet.getAddress(),
    });

  const { args } = SwapRouter.INTERFACE.parseTransaction({
    value: swapValue,
    data: swapData,
  });

  const contract = new ethers.Contract(
    SWAP_ROUTER_ADDRESS,
    SWAP_ROUTER_ABI,
    wallet
  );
  const params = {
    tokenIn: args[0].tokenIn,
    tokenOut: args[0].tokenOut,
    fee: args[0].fee,
    recipient: args[0].recipient,
    deadline: args[0].deadline.toString(),
    amountIn: args[0].amountIn.toString(),
    amountOutMinimum: args[0].amountOutMinimum.toString(),
    sqrtPriceLimitX96: 0,
  };

  console.log("Swap parameters for UP -> WETH:", {
    tokenIn: params.tokenIn,
    tokenOut: params.tokenOut,
    amountIn: ethers.formatUnits(params.amountIn, UP_TOKEN.decimals) + " UP",
    amountOutMinimum:
      ethers.formatUnits(params.amountOutMinimum, WETH_TOKEN.decimals) +
      " WETH",
  });

  const swap = {
    to: SWAP_ROUTER_ADDRESS,
    data: contract.interface.encodeFunctionData("exactInputSingle", [params]),
  };

  return {
    approval,
    swap,
    amountOut,
  };
}

async function executeTransaction(tx: any, description: string) {
  if (!tx) return;
  console.log(`Sending transaction: ${description}`);
  try {
    const response = await wallet.sendTransaction(tx);
    console.log(
      `Transaction sent: ${response.hash}. Waiting for confirmation...`
    );
    await response.wait();
    console.log(`Transaction confirmed: ${description}`);
  } catch (error) {
    console.error(`Error sending transaction (${description}):`, error);
    throw error; // Re-throw to stop the process if a critical transaction fails
  }
}

async function getUPTokenBalance(): Promise<bigint> {
  if (!UP_TOKEN) throw new Error("UP_TOKEN not initialized");
  const contract = new ethers.Contract(
    UP_TOKEN.address,
    ["function balanceOf(address) view returns (uint256)"],
    provider
  );
  const balance = await contract.balanceOf(wallet.address);
  console.log(
    `Current UP Token balance: ${ethers.formatUnits(
      balance,
      UP_TOKEN.decimals
    )}`
  );
  return balance;
}

const main = async () => {
  console.log("Starting Uniswap trading bot...");
  console.log(
    `User settings: Swap Amount: ${ETH_AMOUNT_TO_SWAP} ETH, Cycles per run: ${SWAP_CYCLES}, Repeat Interval: ${REPEAT_INTERVAL_MINUTES} minutes.`
  );

  // Initialize pool and tokens first
  const pool = await getPool(POOL_ADDRESS);
  if (!WETH_TOKEN || !UP_TOKEN) {
    console.error("Failed to initialize WETH or UP token. Exiting.");
    return;
  }

  while (true) {
    console.log(
      `\n--- Starting new trading iteration at ${new Date().toISOString()} ---`
    );
    try {
      for (let i = 0; i < SWAP_CYCLES; i++) {
        console.log(`\n--- Cycle ${i + 1} of ${SWAP_CYCLES} ---`);

        // 1. Swap WETH for UP
        console.log("\nStep 1: Swapping WETH for UP");
        const {
          deposit: wethDepositTx,
          approval: wethApprovalTx,
          swap: wethToUpSwapTx,
          amountOut: receivedUpAmount,
        } = await generateWethToUpSwapTxn(ETH_AMOUNT_TO_SWAP, pool);

        await executeTransaction(wethDepositTx, "Wrap ETH to WETH");
        await executeTransaction(wethApprovalTx, `Approve WETH for SwapRouter`);
        await executeTransaction(wethToUpSwapTx, `Swap WETH for UP`);

        if (!receivedUpAmount || receivedUpAmount === 0n) {
          console.warn(
            "Expected to receive UP tokens from the swap, but calculated amount is 0. Skipping reverse swap for this cycle."
          );
          continue; // Skip to next cycle if expected UP tokens are 0
        }

        // Wait a bit before swapping back
        await new Promise((resolve) => setTimeout(resolve, 5000)); // 5 seconds delay

        // 2. Swap UP back to WETH
        console.log("\nStep 2: Swapping UP back to WETH");
        const upBalance = await getUPTokenBalance();
        if (upBalance === 0n) {
          console.log(
            "No UP tokens available to swap back. Skipping reverse swap."
          );
          continue;
        }
        // Use the lower of upBalance or receivedUpAmount to ensure we don't try to swap more than we have
        const amountInUP =
          upBalance < receivedUpAmount ? upBalance : receivedUpAmount;

        const {
          approval: upApprovalTx,
          swap: upToWethSwapTx,
          amountOut: receivedWethAmount,
        } = await generateUpToWethSwapTxn(amountInUP, pool);

        await executeTransaction(upApprovalTx, `Approve UP for SwapRouter`);
        await executeTransaction(upToWethSwapTx, `Swap UP for WETH`);
        console.log(
          `Successfully swapped UP for ${ethers.formatUnits(
            receivedWethAmount,
            WETH_TOKEN.decimals
          )} WETH`
        );
      }
    } catch (error) {
      console.error("An error occurred during the trading cycle:", error);
      // We'll log the error and continue to the next interval
    }

    console.log(
      `\n--- Trading iteration finished. Waiting for ${REPEAT_INTERVAL_MINUTES} minutes before next run. ---`
    );
    await new Promise((resolve) =>
      setTimeout(resolve, REPEAT_INTERVAL_MINUTES * 60 * 1000)
    );
  }
};

main().catch((error) => {
  console.error("Unhandled error in main execution:", error);
  process.exit(1);
});
