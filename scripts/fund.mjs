// Sets your sponsor's gas price cap in SponsorRegistry and, optionally, locks funds.
//   npm run fund                       show the current vault state
//   npm run fund -- --broadcast        set the cap (needed even if the organisers fund you)
//   npm run fund -- 25 --broadcast     set the cap and lock 25 PHRS from the owner account
import {formatEther, formatGwei, parseAbi, parseEther, parseGwei} from 'viem';
import {ADDRESSES, account, compilePolicy, confirmed, policyAddress, publicClient, walletFor} from './common.mjs';

const broadcast = process.argv.includes('--broadcast');
const amount = process.argv.slice(2).find((a) => !a.startsWith('--'));
const owner = account('PRIVATE_KEY_OWNER');
const policy = policyAddress();
const {abi} = compilePolicy();
const registryAbi = parseAbi([
  'function lockedBalanceOf(address) view returns (uint256)',
  'function maxGasPriceOf(address) view returns (uint256)',
]);
const read = (functionName) =>
  publicClient.readContract({address: ADDRESSES.sponsorRegistry, abi: registryAbi, functionName, args: [policy]});
const cap = parseGwei(process.env.VAULT_MAX_GAS_PRICE_GWEI || '1');

const show = async () =>
  console.log(`Policy ${policy}: locked ${formatEther(await read('lockedBalanceOf'))} PHRS, gas price cap ${formatGwei(await read('maxGasPriceOf'))} gwei`);

await show();
console.log(`Network gas price: ${formatGwei(await publicClient.getGasPrice())} gwei. Cap to set: ${formatGwei(cap)} gwei.`);
if (!broadcast) {
  console.log('Dry run. Add --broadcast to send.');
  process.exit(0);
}
const wallet = walletFor(owner);
await confirmed(await wallet.writeContract({address: policy, abi, functionName: 'setVaultMaxGasPrice', args: [cap]}));
if (amount) {
  await confirmed(await wallet.writeContract({address: policy, abi, functionName: 'fundAndLock', value: parseEther(amount)}));
}
await show();
