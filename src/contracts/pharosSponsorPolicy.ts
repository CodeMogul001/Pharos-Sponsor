import {defineChain, parseAbi} from 'viem';

export const pharosAtlanticTestnet = defineChain({
  id: 688689,
  name: 'Pharos Atlantic Testnet',
  nativeCurrency: {
    name: 'Pharos',
    symbol: 'PHRS',
    decimals: 18,
  },
  rpcUrls: {
    default: {
      http: ['https://atlantic.dplabs-internal.com'],
      webSocket: ['wss://atlantic.dplabs-internal.com'],
    },
  },
  blockExplorers: {
    default: {
      name: 'Pharos Atlantic Scan',
      url: 'https://atlantic.pharosscan.xyz',
    },
  },
  testnet: true,
});

export interface PaymentContextInput {
  sender: `0x${string}`;
  target: `0x${string}`;
  selector: `0x${string}`;
  gasLimit: bigint;
  maxFeePerGas: bigint;
  value: bigint;
  nonce: bigint;
  payerData: `0x${string}`;
}

export interface TargetAllowlistEntry {
  target: `0x${string}`;
  allowed: boolean;
  selectors: `0x${string}`[];
}

export interface PolicyEventRecord {
  id: string;
  type: 'approved' | 'rejected';
  sender: `0x${string}`;
  target: `0x${string}`;
  selector: `0x${string}`;
  gasLimit: string;
  detail: string;
  reasonCode?: number;
  windowCount?: number;
  timestamp: number;
  txHash?: `0x${string}`;
  source: 'on-chain' | 'simulator';
}

export const REASON_CODE_LABELS: Record<number, string> = {
  0: 'Approved',
  1: 'Policy Paused',
  2: 'Target Not Allowlisted',
  3: 'Selector Not Allowlisted',
  4: 'Gas Limit Exceeded',
  5: 'Rate Limit Exceeded',
  6: 'Malformed Voucher',
  7: 'Voucher Expired',
  8: 'Invalid Voucher Signer',
  9: 'Voucher Already Redeemed',
  10: 'Unauthorized Executor',
};

export const PHAROS_SPONSOR_POLICY_ABI = parseAbi([
  'struct PaymentContext { address sender; address target; bytes4 selector; uint256 gasLimit; uint256 maxFeePerGas; uint256 value; uint256 nonce; bytes payerData; }',
  'struct TargetAllowlistEntry { address target; bool allowed; bytes4[] selectors; }',
  'function owner() view returns (address)',
  'function paused() view returns (bool)',
  'function sponsorExecutor() view returns (address)',
  'function maxGasLimit() view returns (uint256)',
  'function rateLimitMaxCalls() view returns (uint256)',
  'function rateLimitWindowSeconds() view returns (uint256)',
  'function voucherRequired() view returns (bool)',
  'function voucherSigner() view returns (address)',
  'function allowedTargets(address target) view returns (bool)',
  'function allowedSelectors(address target, bytes4 selector) view returns (bool)',
  'function getAllowlist() view returns (TargetAllowlistEntry[] entries)',
  'function getSenderQuota(address sender) view returns (uint256 usedInWindow, uint256 remainingInWindow, uint256 windowResetAt)',
  'function voucherDigest(address sender, address target, bytes4 selector, uint256 gasLimit, uint256 nonce, uint256 validUntil) view returns (bytes32)',
  'function previewWillPay(PaymentContext ctx) view returns (bool approved, uint8 reasonCode, string reason)',
  'function willPay(PaymentContext ctx) returns (bool)',
  'function setAllowedTarget(address target, bool allowed)',
  'function setAllowedSelector(address target, bytes4 selector, bool allowed)',
  'function allowTargetWithSelectors(address target, bytes4[] selectors)',
  'function setMaxGasLimit(uint256 newMaxGasLimit)',
  'function setRateLimit(uint256 maxCalls, uint256 windowSeconds)',
  'function setVoucherConfig(bool required, address signer)',
  'function setPaused(bool _paused)',
  'event SponsorshipApproved(address indexed sender, address indexed target, bytes4 indexed selector, uint256 gasLimit, uint256 windowCount)',
  'event SponsorshipRejected(address indexed sender, address indexed target, bytes4 indexed selector, uint256 gasLimit, uint8 reasonCode, string reason)',
  'event TargetAllowlistUpdated(address indexed target, bool allowed)',
  'event SelectorAllowlistUpdated(address indexed target, bytes4 indexed selector, bool allowed)',
  'event GasCapUpdated(uint256 previousMaxGasLimit, uint256 newMaxGasLimit)',
  'event RateLimitUpdated(uint256 maxCalls, uint256 windowSeconds)',
  'event VoucherConfigUpdated(bool required, address indexed signer)',
]);
