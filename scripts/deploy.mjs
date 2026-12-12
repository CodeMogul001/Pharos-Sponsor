// Deploys PharosSponsorPolicy, allowlists ReferenceApp.run(uint256) and budgets accounts A and B.
// Dry run by default:  npm run deploy
// Send transactions:   npm run deploy -- --broadcast
import {formatEther, parseGwei, parseEther, toFunctionSelector} from 'viem';
import {
  ADDRESSES, EXPLORER, account, chain, compilePolicy, confirmed, publicClient, saveDeployment, walletFor,
} from './common.mjs';

const broadcast = process.argv.includes('--broadcast');
const owner = account('PRIVATE_KEY_OWNER');
const a = account('PRIVATE_KEY_A');
const b = account('PRIVATE_KEY_B');

const limits = {
  maxGasLimit: BigInt(process.env.MAX_GAS_LIMIT || 300000),
  maxFeePerGas: parseGwei(process.env.MAX_FEE_GWEI || '20'),
  maxCallsPerPeriod: BigInt(process.env.MAX_CALLS_PER_PERIOD || 10),
  budgetWei: parseEther(process.env.BUDGET_PER_ACCOUNT || '0.02'),
};

if (await publicClient.getChainId() !== chain.id) throw new Error('RPC is not Pharos Atlantic (688689).');
const {abi, bytecode} = compilePolicy();
console.log(`Owner ${owner.address}, balance ${formatEther(await publicClient.getBalance({address: owner.address}))} PHRS`);
console.log('Limits:', Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, String(v)])));
console.log(`Budgets for A ${a.address} and B ${b.address}; everyone else has none.`);
if (!broadcast) {
  console.log('\nDry run. Add --broadcast to deploy.');
  process.exit(0);
}

const wallet = walletFor(owner);
const deployHash = await wallet.deployContract({
  abi,
  bytecode,
  args: [
    ADDRESSES.sponsorRegistry, owner.address,
    limits.maxGasLimit, limits.maxFeePerGas, limits.maxCallsPerPeriod,
    0n, // default budget: only accounts set below are sponsored
  ],
});
const {contractAddress: policy, blockNumber} = await confirmed(deployHash);
console.log(`Policy deployed: ${EXPLORER}/address/${policy}`);
saveDeployment({chainId: chain.id, policy, deployTx: deployHash, block: String(blockNumber), owner: owner.address});

const setup = [
  ['allowTargetWithSelectors', [ADDRESSES.referenceApp, [toFunctionSelector('run(uint256)')]]],
  ['setBudget', [a.address, limits.budgetWei]],
  ['setBudget', [b.address, limits.budgetWei]],
];
for (const [functionName, args] of setup) {
  const hash = await wallet.writeContract({address: policy, abi, functionName, args});
  await confirmed(hash);
  console.log(`${functionName}: ${hash}`);
}
console.log('\nSaved deployments/atlantic.json. Next: npm run verify -- --broadcast');
