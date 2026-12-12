import {readFileSync, existsSync, mkdirSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import solc from 'solc';
import {createPublicClient, createWalletClient, defineChain, http, parseAbi} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

if (existsSync(path.join(ROOT, '.env'))) process.loadEnvFile(path.join(ROOT, '.env'));

export const RPC_URL = process.env.PHAROS_RPC_URL || 'https://atlantic.dplabs-internal.com';
export const EXPLORER = 'https://atlantic.pharosscan.xyz';

export const ADDRESSES = {
  sponsorRegistry: '0x6971878d08a820dcd2ac83a879752788ade4f6c5',
  challengeSponsor: process.env.PHAROS_CHALLENGE_SPONSOR || '0xfa219F1493D5ee63cEbC266327E40F0A299D431B',
  referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983',
};

export const chain = defineChain({
  id: 688689,
  name: 'Pharos Atlantic Testnet',
  nativeCurrency: {name: 'Pharos', symbol: 'PHRS', decimals: 18},
  rpcUrls: {default: {http: [RPC_URL]}},
});

export const publicClient = createPublicClient({chain, transport: http(RPC_URL, {retryCount: 3})});

export function account(name, {required = true} = {}) {
  const key = process.env[name];
  if (!key) {
    if (required) throw new Error(`Set ${name} in .env (see .env.example).`);
    return null;
  }
  return privateKeyToAccount(key.startsWith('0x') ? key : `0x${key}`);
}

export const walletFor = (acct) => createWalletClient({account: acct, chain, transport: http(RPC_URL)});

export function compilePolicy() {
  const read = (p) => ({content: readFileSync(path.join(ROOT, 'contracts', p), 'utf8')});
  const input = {
    language: 'Solidity',
    sources: {
      'PharosSponsorPolicy.sol': read('PharosSponsorPolicy.sol'),
      'interfaces/ISponsor.sol': read('interfaces/ISponsor.sol'),
    },
    settings: {
      optimizer: {enabled: true, runs: 200},
      outputSelection: {'*': {'*': ['abi', 'evm.bytecode.object']}},
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors || []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts['PharosSponsorPolicy.sol'].PharosSponsorPolicy;
  return {abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`};
}

export const challengeAbi = parseAbi([
  'function remainingBudgetWei(address) view returns (uint256)',
  'function maxGasLimitPerTx() view returns (uint64)',
]);
export const referenceAbi = parseAbi(['function run(uint256) pure returns (uint256)']);

const DEPLOYMENT = path.join(ROOT, 'deployments', 'atlantic.json');

export function saveDeployment(data) {
  mkdirSync(path.dirname(DEPLOYMENT), {recursive: true});
  writeFileSync(DEPLOYMENT, `${JSON.stringify(data, null, 2)}\n`);
}

export function policyAddress() {
  if (process.env.POLICY_ADDRESS) return process.env.POLICY_ADDRESS;
  if (existsSync(DEPLOYMENT)) return JSON.parse(readFileSync(DEPLOYMENT, 'utf8')).policy;
  throw new Error('No policy address. Run `npm run deploy -- --broadcast` or set POLICY_ADDRESS.');
}

export async function confirmed(hash) {
  const receipt = await publicClient.waitForTransactionReceipt({hash, timeout: 90_000});
  if (receipt.status !== 'success') throw new Error(`Transaction failed: ${EXPLORER}/tx/${hash}`);
  return receipt;
}
