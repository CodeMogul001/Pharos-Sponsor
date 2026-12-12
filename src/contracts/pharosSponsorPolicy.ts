import {defineChain, parseAbi, type Address, type Hex} from 'viem';

export const pharosAtlanticTestnet = defineChain({
  id: 688689,
  name: 'Pharos Atlantic Testnet',
  nativeCurrency: {name: 'Pharos', symbol: 'PHRS', decimals: 18},
  rpcUrls: {
    default: {
      http: ['https://atlantic.dplabs-internal.com'],
      webSocket: ['wss://atlantic.dplabs-internal.com'],
    },
  },
  blockExplorers: {
    default: {name: 'Pharos Atlantic Scan', url: 'https://atlantic.pharosscan.xyz'},
  },
  testnet: true,
});

/** What the console form collects. `toPaymentContext` turns it into the on-chain struct. */
export interface PaymentContextInput {
  sender: Address;
  target: Address;
  selector: Hex;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  value: bigint;
  nonce: bigint;
  payerData: Hex;
}

/** The single-call form of Pharos's 8-field PaymentContext. The selector is the calldata. */
export function toPaymentContext(ctx: PaymentContextInput) {
  return {
    chainId: BigInt(pharosAtlanticTestnet.id),
    sender: ctx.sender,
    nonce: ctx.nonce,
    gasLimit: ctx.gasLimit,
    maxFeePerGas: ctx.maxFeePerGas,
    effectivePriorityFeePerGas: 0n,
    calls: [{to: ctx.target, value: ctx.value, data: ctx.selector}],
    payerData: ctx.payerData,
  };
}

export interface TargetAllowlistEntry {
  target: Address;
  allowed: boolean;
  selectors: Hex[];
}

export interface PolicyEventRecord {
  id: string;
  type: 'approved' | 'rejected';
  sender: Address;
  target: Address;
  selector: Hex;
  gasLimit: string;
  detail: string;
  reasonCode?: number;
  timestamp: number;
  txHash?: Hex;
  source: 'on-chain' | 'simulator';
}

export const REASON_CODE_LABELS: Record<number, string> = {
  0: 'Approved',
  1: 'Policy paused',
  2: 'Target not allowlisted',
  3: 'Selector not allowlisted',
  4: 'Gas limit over cap',
  5: 'Call quota used up',
  6: 'Malformed voucher',
  7: 'Voucher expired',
  8: 'Wrong voucher signer',
  9: 'Voucher already used',
  10: 'Caller is not the sender',
  11: 'Wrong chain',
  12: 'Not exactly one call',
  13: 'Nonzero value',
  14: 'Max fee over cap',
  15: 'Budget used up',
};

export const PHAROS_SPONSOR_POLICY_ABI = parseAbi([
  'struct Call { address to; uint256 value; bytes data; }',
  'struct PaymentContext { uint256 chainId; address sender; uint64 nonce; uint64 gasLimit; uint256 maxFeePerGas; uint256 effectivePriorityFeePerGas; Call[] calls; bytes payerData; }',
  'struct TargetAllowlistEntry { address target; bool allowed; bytes4[] selectors; }',
  'function owner() view returns (address)',
  'function paused() view returns (bool)',
  'function maxGasLimit() view returns (uint64)',
  'function maxFeePerGasCap() view returns (uint128)',
  'function maxCallsPerPeriod() view returns (uint64)',
  'function defaultBudgetWei() view returns (uint128)',
  'function currentPeriod() view returns (uint64)',
  'function voucherRequired() view returns (bool)',
  'function voucherSigner() view returns (address)',
  'function getAllowlist() view returns (TargetAllowlistEntry[] entries)',
  'function getSenderQuota(address sender) view returns (uint256 callsUsed, uint256 spentWei, uint256 remainingWei)',
  'function voucherDigest(PaymentContext ctx, uint64 validThroughPeriod) view returns (bytes32)',
  'function previewWillPay(PaymentContext ctx) view returns (bool approved, uint8 reasonCode)',
  'function willPay(PaymentContext ctx) returns (bool)',
  'function setAllowedTarget(address target, bool allowed)',
  'function setAllowedSelector(address target, bytes4 selector, bool allowed)',
  'function allowTargetWithSelectors(address target, bytes4[] selectors)',
  'function setLimits(uint64 gasCap, uint128 feeCap, uint64 callsPerPeriod, uint128 budgetWei)',
  'function setBudget(address account, uint128 amountWei)',
  'function newPeriod()',
  'function setVoucherConfig(bool required, address signer)',
  'function setPaused(bool paused_)',
  'event SponsorshipApproved(address indexed sender, address indexed target, bytes4 indexed selector, uint256 gasLimit, uint256 reservedWei, uint256 remainingWei)',
  'event SponsorshipRejected(address indexed sender, address indexed target, bytes4 indexed selector, uint256 gasLimit, uint8 reasonCode)',
]);
