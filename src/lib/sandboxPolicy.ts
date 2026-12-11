import {
  decodeAbiParameters,
  encodeAbiParameters,
  keccak256,
  recoverMessageAddress,
  type Address,
  type Hex,
} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {
  pharosAtlanticTestnet,
  type PaymentContextInput,
  type PolicyEventRecord,
  type TargetAllowlistEntry,
} from '../contracts/pharosSponsorPolicy';

// Deterministic local test signer for the Sandbox Voucher Generator (not a production key)
export const SANDBOX_TEST_SIGNER_PK: Hex =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
export const sandboxSignerAccount = privateKeyToAccount(SANDBOX_TEST_SIGNER_PK);

export const SANDBOX_POLICY_ADDRESS: Address = '0x5300000000000000000000000000000000000689';

export interface SandboxPolicyState {
  owner: Address;
  paused: boolean;
  maxGasLimit: bigint;
  rateLimitMaxCalls: number;
  rateLimitWindowSeconds: number;
  voucherRequired: boolean;
  voucherSigner: Address;
  allowlist: TargetAllowlistEntry[];
  targetLabels: Record<string, string>;
  selectorLabels: Record<string, string>;
  senderUsage: Record<string, {windowStart: number; count: number}>;
  usedVouchers: Record<string, boolean>;
  events: PolicyEventRecord[];
}

export interface RuleCheckResult {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface SimulationResult {
  approved: boolean;
  reasonCode: number;
  reason: string;
  checks: RuleCheckResult[];
  voucherHash?: Hex;
}

export const DEFAULT_DEMO_TARGETS = {
  counterContract: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F' as Address,
  tokenFaucet: '0x4B20993Bc481177ec7E8f571ceCaE8A9e22C02db' as Address,
};

export function createInitialSandboxState(): SandboxPolicyState {
  const now = Math.floor(Date.now() / 1000);
  return {
    owner: sandboxSignerAccount.address,
    paused: false,
    maxGasLimit: 350_000n,
    rateLimitMaxCalls: 5,
    rateLimitWindowSeconds: 3600,
    voucherRequired: false,
    voucherSigner: sandboxSignerAccount.address,
    allowlist: [
      {
        target: DEFAULT_DEMO_TARGETS.counterContract,
        allowed: true,
        selectors: ['0xd09de08a', '0x3fb5c1cb'], // increment(), setNumber(uint256)
      },
      {
        target: DEFAULT_DEMO_TARGETS.tokenFaucet,
        allowed: true,
        selectors: ['0x4e71d92d', '0xa9059cbb'], // claim(), transfer(address,uint256)
      },
    ],
    targetLabels: {
      [DEFAULT_DEMO_TARGETS.counterContract.toLowerCase()]: 'Atlantic Counter Demo',
      [DEFAULT_DEMO_TARGETS.tokenFaucet.toLowerCase()]: 'Testnet PHRS Faucet',
    },
    selectorLabels: {
      '0xd09de08a': 'increment()',
      '0x3fb5c1cb': 'setNumber(uint256)',
      '0x4e71d92d': 'claim()',
      '0xa9059cbb': 'transfer(address,uint256)',
    },
    senderUsage: {},
    usedVouchers: {},
    events: [
      {
        id: 'seed-1',
        type: 'approved',
        sender: '0x90F79bf6EB2c4f870365E785982E1f101E93b906',
        target: DEFAULT_DEMO_TARGETS.tokenFaucet,
        selector: '0x4e71d92d',
        gasLimit: '142000',
        detail: 'Approved · Window count 1/5',
        windowCount: 1,
        timestamp: now - 420,
        source: 'simulator',
      },
      {
        id: 'seed-2',
        type: 'rejected',
        sender: '0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65',
        target: DEFAULT_DEMO_TARGETS.counterContract,
        selector: '0x095ea7b3',
        gasLimit: '180000',
        detail: 'Code 3 · Function selector not allowlisted',
        reasonCode: 3,
        timestamp: now - 195,
        source: 'simulator',
      },
    ],
  };
}

export function computeVoucherDigest(
  policyAddress: Address,
  ctx: Pick<PaymentContextInput, 'sender' | 'target' | 'selector' | 'gasLimit' | 'nonce'>,
  validUntil: bigint,
  chainId: number = pharosAtlanticTestnet.id
): Hex {
  const encoded = encodeAbiParameters(
    [
      {type: 'uint256'},
      {type: 'address'},
      {type: 'address'},
      {type: 'address'},
      {type: 'bytes4'},
      {type: 'uint256'},
      {type: 'uint256'},
      {type: 'uint256'},
    ],
    [
      BigInt(chainId),
      policyAddress,
      ctx.sender,
      ctx.target,
      ctx.selector,
      ctx.gasLimit,
      ctx.nonce,
      validUntil,
    ]
  );
  return keccak256(encoded);
}

export function encodePayerDataVoucher(validUntil: bigint, signature: Hex): Hex {
  return encodeAbiParameters(
    [{type: 'uint256'}, {type: 'bytes'}],
    [validUntil, signature]
  );
}

export async function signSandboxVoucher(
  policyAddress: Address,
  ctx: Pick<PaymentContextInput, 'sender' | 'target' | 'selector' | 'gasLimit' | 'nonce'>,
  validUntil: bigint
): Promise<Hex> {
  const digest = computeVoucherDigest(policyAddress, ctx, validUntil);
  const sig = await sandboxSignerAccount.signMessage({
    message: {raw: digest},
  });
  return encodePayerDataVoucher(validUntil, sig);
}

export async function evaluateSandboxPolicy(
  state: SandboxPolicyState,
  ctx: PaymentContextInput,
  policyAddress: Address = SANDBOX_POLICY_ADDRESS
): Promise<SimulationResult> {
  const now = Math.floor(Date.now() / 1000);
  const checks: RuleCheckResult[] = [];

  // 0. Pause check
  const notPaused = !state.paused;
  checks.push({
    rule: 'Policy Status',
    passed: notPaused,
    detail: notPaused ? 'Policy is active' : 'Policy is paused by owner',
  });
  if (!notPaused) {
    return {
      approved: false,
      reasonCode: 1,
      reason: 'Sponsorship policy is paused',
      checks,
    };
  }

  // 1a. Target allowlist
  const targetEntry = state.allowlist.find(
    (entry) => entry.target.toLowerCase() === ctx.target.toLowerCase() && entry.allowed
  );
  checks.push({
    rule: 'Target Contract Allowlist',
    passed: Boolean(targetEntry),
    detail: targetEntry
      ? `Target ${ctx.target.slice(0, 10)}... is allowlisted`
      : 'Target contract is not in allowlist',
  });
  if (!targetEntry) {
    return {
      approved: false,
      reasonCode: 2,
      reason: 'Target contract not allowlisted',
      checks,
    };
  }

  // 1b. Selector allowlist
  const selectorAllowed = targetEntry.selectors.some(
    (s) => s.toLowerCase() === ctx.selector.toLowerCase()
  );
  checks.push({
    rule: 'Function Selector Allowlist',
    passed: selectorAllowed,
    detail: selectorAllowed
      ? `Selector ${ctx.selector} permitted on target`
      : `Selector ${ctx.selector} is not allowlisted for target`,
  });
  if (!selectorAllowed) {
    return {
      approved: false,
      reasonCode: 3,
      reason: 'Function selector not allowlisted',
      checks,
    };
  }

  // 2. Gas limit cap
  const gasOk = ctx.gasLimit > 0n && ctx.gasLimit <= state.maxGasLimit;
  checks.push({
    rule: 'Per-Call Gas Limit Cap',
    passed: gasOk,
    detail: gasOk
      ? `${ctx.gasLimit.toLocaleString()} <= ${state.maxGasLimit.toLocaleString()} gas cap`
      : `${ctx.gasLimit.toLocaleString()} exceeds cap (${state.maxGasLimit.toLocaleString()})`,
  });
  if (!gasOk) {
    return {
      approved: false,
      reasonCode: 4,
      reason: 'Gas limit exceeds policy cap',
      checks,
    };
  }

  // 3. Rate limit
  let rateOk = true;
  let rateDetail = 'Rate limiting disabled';
  if (state.rateLimitMaxCalls > 0 && state.rateLimitWindowSeconds > 0) {
    const usage = state.senderUsage[ctx.sender.toLowerCase()];
    const active =
      usage && usage.windowStart > 0 && now < usage.windowStart + state.rateLimitWindowSeconds;
    const currentCount = active ? usage.count : 0;
    rateOk = currentCount < state.rateLimitMaxCalls;
    rateDetail = rateOk
      ? `${currentCount}/${state.rateLimitMaxCalls} calls used in current ${state.rateLimitWindowSeconds}s window`
      : `Quota exhausted (${currentCount}/${state.rateLimitMaxCalls} calls in window)`;
  }
  checks.push({
    rule: 'Per-Address Rate Limit',
    passed: rateOk,
    detail: rateDetail,
  });
  if (!rateOk) {
    return {
      approved: false,
      reasonCode: 5,
      reason: 'Sender rate limit exceeded',
      checks,
    };
  }

  // 4. Optional ECDSA voucher check
  const hasPayerData = ctx.payerData && ctx.payerData !== '0x' && ctx.payerData.length > 2;
  const shouldCheckVoucher =
    state.voucherRequired ||
    (hasPayerData && state.voucherSigner !== '0x0000000000000000000000000000000000000000');

  let voucherHash: Hex | undefined;
  if (!shouldCheckVoucher) {
    checks.push({
      rule: 'Voucher Signature (payerData)',
      passed: true,
      detail: 'Voucher optional and not provided',
    });
  } else {
    try {
      if (!hasPayerData) {
        throw new Error('MISSING');
      }
      const [validUntil, sig] = decodeAbiParameters(
        [{type: 'uint256'}, {type: 'bytes'}],
        ctx.payerData
      );
      if (sig.length !== 132) {
        // 0x + 65 bytes * 2 = 132 chars
        throw new Error('MALFORMED');
      }
      if (BigInt(now) > validUntil) {
        checks.push({
          rule: 'Voucher Signature (payerData)',
          passed: false,
          detail: `Voucher expired at unix ${validUntil.toString()}`,
        });
        return {
          approved: false,
          reasonCode: 7,
          reason: 'Voucher expired',
          checks,
        };
      }
      const digest = computeVoucherDigest(policyAddress, ctx, validUntil);
      if (state.usedVouchers[digest]) {
        checks.push({
          rule: 'Voucher Signature (payerData)',
          passed: false,
          detail: 'Voucher digest was already redeemed',
        });
        return {
          approved: false,
          reasonCode: 9,
          reason: 'Voucher already redeemed',
          checks,
        };
      }
      const recovered = await recoverMessageAddress({
        message: {raw: digest},
        signature: sig,
      });
      if (recovered.toLowerCase() !== state.voucherSigner.toLowerCase()) {
        checks.push({
          rule: 'Voucher Signature (payerData)',
          passed: false,
          detail: `Recovered ${recovered.slice(0, 10)}..., expected ${state.voucherSigner.slice(0, 10)}...`,
        });
        return {
          approved: false,
          reasonCode: 8,
          reason: 'Voucher signer mismatch',
          checks,
        };
      }
      voucherHash = digest;
      checks.push({
        rule: 'Voucher Signature (payerData)',
        passed: true,
        detail: `Verified ECDSA voucher from ${state.voucherSigner.slice(0, 10)}...`,
      });
    } catch {
      checks.push({
        rule: 'Voucher Signature (payerData)',
        passed: false,
        detail: 'Missing or malformed ABI-encoded (uint256 validUntil, bytes signature)',
      });
      return {
        approved: false,
        reasonCode: 6,
        reason: 'Missing or malformed payerData voucher',
        checks,
      };
    }
  }

  return {
    approved: true,
    reasonCode: 0,
    reason: 'Approved',
    checks,
    voucherHash,
  };
}
