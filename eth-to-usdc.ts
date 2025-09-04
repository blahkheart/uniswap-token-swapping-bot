import { CurrencyAmount, Percent, Token, TradeType } from "@uniswap/sdk-core";
import { Pool, Route, Trade, SwapRouter } from "@uniswap/v3-sdk";
import { ethers } from "ethers";
import IUniswapV3PoolABI from "@uniswap/v3-core/artifacts/contracts/interfaces/IUniswapV3Pool.sol/IUniswapV3Pool.json";
import QUOTER_ABI from "./ABI/quoter.ts";
import SWAP_ROUTER_ABI from "./ABI/swapRouter2.ts";

// User Settings
const ETH_AMOUNT_TO_SWAP = "0.001"; // Amount of ETH to swap to USDC
const SLIPPAGE = new Percent(50, 10_000); // 0.5%
const DEADLINE_DELAY = 60 * 5; // 5 minutes

// Network and Contract Addresses
const POOL_ADDRESS = "0xd0b53D9277642d899DF5C87A3966A349A798F224"; // ETH/USDC Pool on Base
const QUOTER_ADDRESS = "0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a";
const SWAP_ROUTER_ADDRESS = "0x2626664c2603336E57B271c5C0b26F421741e481";

// Base network addresses
const WETH_ADDRESS = "0x4200000000000000000000000000000000000006"; // WETH on Base
const USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913"; // USDC on Base

const provider = new ethers.JsonRpcProvider(process.env.RPC_URL!);
const wallet = new ethers.Wallet(process.env.PKEY!, provider);

let WETH_TOKEN: Token;
let USDC_TOKEN: Token;

function log(message: string) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

function logStep(step: number, message: string) {
  console.log(`[${new Date().toISOString()}] STEP ${step}: ${message}`);
}

async function getToken(address: string): Promise<Token> {
  log(`Fetching token details for address: ${address}`);
  const contract = new ethers.Contract(
    address,
    [
      "function symbol() view returns (string)",
      "function decimals() view returns (uint8)",
      "function name() view returns (string)",
    ],
    provider
  );
  
  const [symbol, decimals, name] = await Promise.all([
    contract.symbol(),
    contract.decimals(),
    contract.name(),
  ]);
  
  log(`Token details: ${name} (${symbol}), Decimals: ${decimals}`);
  const chainId = (await provider.getNetwork()).chainId;
  return new Token(Number(chainId), address, Number(decimals), symbol, name);
}

async function initializeTokens() {
  logStep(1, "Initializing tokens");
  WETH_TOKEN = await getToken(WETH_ADDRESS);
  USDC_TOKEN = await getToken(USDC_ADDRESS);
  log(`✅ Initialized WETH: ${WETH_TOKEN.symbol} (${WETH_TOKEN.address})`);
  log(`✅ Initialized USDC: ${USDC_TOKEN.symbol} (${USDC_TOKEN.address})`);
}

async function getPool(address: string) {
  logStep(2, "Fetching pool details");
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

  log(`Pool token0: ${token0Addr}`);
  log(`Pool token1: ${token1Addr}`);
  log(`Pool fee: ${fee}`);
  log(`Pool liquidity: ${liquidity.toString()}`);

  const token0 = await getToken(token0Addr);
  const token1 = await getToken(token1Addr);

  log(`✅ Pool initialized with ${token0.symbol}/${token1.symbol}`);

  return new Pool(
    token0,
    token1,
    Number(fee),
    slot0[0].toString(),
    liquidity.toString(),
    Number(slot0[1])
  );
}

async function getQuote(
  amountIn: bigint,
  tokenIn: Token,
  tokenOut: Token,
  fee: number
): Promise<bigint> {
  log(`Getting quote for ${ethers.formatUnits(amountIn, tokenIn.decimals)} ${tokenIn.symbol} -> ${tokenOut.symbol}`);
  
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
    log(`✅ Quote: ${ethers.formatUnits(amountOut, tokenOut.decimals)} ${tokenOut.symbol}`);
    return amountOut;
  } catch (error) {
    log(`❌ Error getting quote: ${error}`);
    throw error;
  }
}

async function checkAndWrapETH(amount: string) {
  logStep(3, "Checking WETH balance and wrapping ETH if needed");
  
  const wethContract = new ethers.Contract(
    WETH_TOKEN.address,
    [
      "function balanceOf(address) view returns (uint256)",
      "function deposit() payable external",
    ],
    wallet
  );

  const amountIn = ethers.parseUnits(amount, WETH_TOKEN.decimals);
  const balance = await wethContract.balanceOf(wallet.address);
  
  log(`Current WETH balance: ${ethers.formatUnits(balance, WETH_TOKEN.decimals)} WETH`);
  log(`Required WETH: ${ethers.formatUnits(amountIn, WETH_TOKEN.decimals)} WETH`);

  if (balance < amountIn) {
    const amountToWrap = amountIn - balance;
    log(`⚠️ Insufficient WETH. Need to wrap ${ethers.formatUnits(amountToWrap, WETH_TOKEN.decimals)} ETH`);
    
    const ethBalance = await provider.getBalance(wallet.address);
    log(`Current ETH balance: ${ethers.formatEther(ethBalance)} ETH`);
    
    if (ethBalance < amountToWrap) {
      throw new Error(`Insufficient ETH balance. Need ${ethers.formatEther(amountToWrap)} ETH but have ${ethers.formatEther(ethBalance)} ETH`);
    }

    log(`🔄 Wrapping ${ethers.formatUnits(amountToWrap, WETH_TOKEN.decimals)} ETH to WETH...`);
    const wrapTx = await wethContract.deposit({ value: amountToWrap });
    log(`📋 Wrap transaction sent: ${wrapTx.hash}`);
    await wrapTx.wait();
    log(`✅ ETH wrapped successfully`);
  } else {
    log(`✅ Sufficient WETH balance available`);
  }
}

async function approveToken(tokenContract: ethers.Contract, tokenSymbol: string, amount: bigint, spender: string) {
  logStep(4, `Checking and approving ${tokenSymbol} allowance`);
  
  const approved = await tokenContract.allowance(wallet.address, spender);
  log(`Current ${tokenSymbol} allowance: ${ethers.formatUnits(approved, tokenSymbol === 'WETH' ? WETH_TOKEN.decimals : USDC_TOKEN.decimals)} ${tokenSymbol}`);

  if (approved < amount) {
    log(`⚠️ Insufficient allowance. Approving ${ethers.formatUnits(amount, tokenSymbol === 'WETH' ? WETH_TOKEN.decimals : USDC_TOKEN.decimals)} ${tokenSymbol}`);
    const approveTx = await tokenContract.approve(spender, amount);
    log(`📋 Approval transaction sent: ${approveTx.hash}`);
    await approveTx.wait();
    log(`✅ ${tokenSymbol} approved successfully`);
  } else {
    log(`✅ Sufficient ${tokenSymbol} allowance available`);
  }
}

async function executeSwap(amount: string, pool: Pool) {
  logStep(5, "Executing swap from WETH to USDC");
  
  const swapRoute = new Route([pool], WETH_TOKEN, USDC_TOKEN);
  const amountIn = ethers.parseUnits(amount, WETH_TOKEN.decimals);

  log(`Swap amount: ${ethers.formatUnits(amountIn, WETH_TOKEN.decimals)} WETH`);

  const amountOut = await getQuote(amountIn, WETH_TOKEN, USDC_TOKEN, pool.fee);

  const wethContract = new ethers.Contract(
    WETH_TOKEN.address,
    [
      "function allowance(address, address) view returns (uint256)",
      "function approve(address, uint256) external",
    ],
    wallet
  );

  await approveToken(wethContract, "WETH", amountIn, SWAP_ROUTER_ADDRESS);

  log(`🔄 Building swap transaction...`);
  const uncheckedTrade = Trade.createUncheckedTrade({
    route: swapRoute,
    inputAmount: CurrencyAmount.fromRawAmount(WETH_TOKEN, amountIn.toString()),
    outputAmount: CurrencyAmount.fromRawAmount(USDC_TOKEN, amountOut.toString()),
    tradeType: TradeType.EXACT_INPUT,
  });

  const { calldata: swapData, value: swapValue } = SwapRouter.swapCallParameters([uncheckedTrade], {
    slippageTolerance: SLIPPAGE,
    deadline: Math.floor(Date.now() / 1000) + DEADLINE_DELAY,
    recipient: await wallet.getAddress(),
  });

  const { args } = SwapRouter.INTERFACE.parseTransaction({
    value: swapValue,
    data: swapData,
  });

  const contract = new ethers.Contract(SWAP_ROUTER_ADDRESS, SWAP_ROUTER_ABI, wallet);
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

  log(`Swap parameters:`);
  log(`  - Token In: ${params.tokenIn} (${WETH_TOKEN.symbol})`);
  log(`  - Token Out: ${params.tokenOut} (${USDC_TOKEN.symbol})`);
  log(`  - Amount In: ${ethers.formatUnits(params.amountIn, WETH_TOKEN.decimals)} WETH`);
  log(`  - Min Amount Out: ${ethers.formatUnits(params.amountOutMinimum, USDC_TOKEN.decimals)} USDC`);
  log(`  - Slippage: ${SLIPPAGE.toFixed(2)}%`);

  log(`🚀 Executing swap transaction...`);
  const swapTx = await contract.exactInputSingle(params);
  log(`📋 Swap transaction sent: ${swapTx.hash}`);
  
  log(`⏳ Waiting for transaction confirmation...`);
  const receipt = await swapTx.wait();
  log(`✅ Swap completed successfully!`);
  log(`📊 Gas used: ${receipt.gasUsed.toString()}`);
  
  return amountOut;
}

async function checkFinalBalances() {
  logStep(6, "Checking final balances");
  
  const wethContract = new ethers.Contract(
    WETH_TOKEN.address,
    ["function balanceOf(address) view returns (uint256)"],
    provider
  );
  
  const usdcContract = new ethers.Contract(
    USDC_TOKEN.address,
    ["function balanceOf(address) view returns (uint256)"],
    provider
  );

  const [wethBalance, usdcBalance, ethBalance] = await Promise.all([
    wethContract.balanceOf(wallet.address),
    usdcContract.balanceOf(wallet.address),
    provider.getBalance(wallet.address)
  ]);

  log(`Final balances:`);
  log(`  - ETH: ${ethers.formatEther(ethBalance)} ETH`);
  log(`  - WETH: ${ethers.formatUnits(wethBalance, WETH_TOKEN.decimals)} WETH`);
  log(`  - USDC: ${ethers.formatUnits(usdcBalance, USDC_TOKEN.decimals)} USDC`);
}

const main = async () => {
  try {
    log(`🚀 Starting ETH to USDC swap script`);
    log(`📝 Configuration:`);
    log(`  - Swap Amount: ${ETH_AMOUNT_TO_SWAP} ETH`);
    log(`  - Pool Address: ${POOL_ADDRESS}`);
    log(`  - Slippage: ${SLIPPAGE.toFixed(2)}%`);
    log(`  - Wallet: ${wallet.address}`);
    
    await initializeTokens();
    const pool = await getPool(POOL_ADDRESS);
    await checkAndWrapETH(ETH_AMOUNT_TO_SWAP);
    const amountOut = await executeSwap(ETH_AMOUNT_TO_SWAP, pool);
    await checkFinalBalances();
    
    log(`🎉 Swap completed successfully!`);
    log(`💰 Expected USDC received: ${ethers.formatUnits(amountOut, USDC_TOKEN.decimals)} USDC`);
    
  } catch (error) {
    log(`❌ Error during swap execution: ${error}`);
    process.exit(1);
  }
};

main().catch((error) => {
  log(`💥 Unhandled error: ${error}`);
  process.exit(1);
});