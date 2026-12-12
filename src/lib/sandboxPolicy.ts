// In-browser mirror of PharosSponsorPolicy.sol, in the same rule order. The contract is the
// authority; this exists so the rules can be tried without a deployment.
import {
  encodeAbiParameters,
  keccak256,
  parseEther,
  parseGwei,
  recoverMessageAddress,
  type Address,
  type Hex,
} from 'viem';
import {privateKeyToAccount} from 'viem/accounts';
import {
  REASON_CODE_LABELS,
  pharosAtlanticTestnet,
  type PaymentContextInput,
  type PolicyEventRecord,
  type TargetAllowlistEntry,
} from '../contracts/pharosSponsorPolicy';

// Public test key (Anvil account #1). Signs sandbox vouchers only; never fund or reuse it.
export const SANDBOX_TEST_SIGNER_PK: Hex =
  '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
export const sandboxSignerAccount = privateKeyToAccount(SANDBOX_TEST_SIGNER_PK);

export const SANDBOX_POLICY_ADDRESS: Address = '0x5300000000000000000000000000000000000689';

export interface SandboxPolicyState {
  owner: Address;
  paused: boolean;
  maxGasLimit: bigint;
  maxFeePerGasCap: bigint;
  maxCallsPerPeriod: number;
  defaultBudgetWei: bigint;
  currentPeriod: bigint;
  voucherRequired: boolean;
  voucherSigner: Address;
  allowlist: TargetAllowlistEntry[];
  targetLabels: Record<string, string>;
  selectorLabels: Record<string, string>;
  budgets: Record<string, bigint>;
  usage: Record<string, {calls: number; spentWei: bigint}>;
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
  referenceApp: '0x8C8bd92385A2945b1C9Dc3e6E33b4b24E09c0983' as Address,
};

export function createInitialSandboxState(): SandboxPolicyState {
  return {
    owner: sandboxSignerAccount.address,
    paused: false,
    maxGasLimit: 300_000n,
    maxFeePerGasCap: parseGwei('20'),
    maxCallsPerPeriod: 5,
    defaultBudgetWei: parseEther('0.002'),
    currentPeriod: 1n,
    voucherRequired: false,
    voucherSigner: sandboxSignerAccount.address,
    allowlist: [
      {target: DEFAULT_DEMO_TARGETS.referenceApp, allowed: true, selectors: ['0xa444f5e9']},
      {target: DEFAULT_DEMO_TARGETS.counterContract, allowed: true, selectors: ['0xd09de08a']},
    ],
    targetLabels: {
      [DEFAULT_DEMO_TARGETS.referenceApp.toLowerCase()]: 'Challenge ReferenceApp',
      [DEFAULT_DEMO_TARGETS.counterContract.toLowerCase()]: 'Counter (demo address)',
    },
    selectorLabels: {'0xa444f5e9': 'run(uint256)', '0xd09de08a': 'increment()'},
    budgets: {},
    usage: {},
    usedVouchers: {},
    events: [],
  };
}

export function computeVoucherDigest(
  policyAddress: Address,
  ctx: PaymentContextInput,
  validThroughPeriod: bigint
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        {type: 'uint256'},
        {type: 'address'},
        {type: 'address'},
        {type: 'uint64'},
        {type: 'uint64'},
        {type: 'uint256'},
        {type: 'address'},
        {type: 'bytes32'},
        {type: 'uint64'},
      ],
      [
        BigInt(pharosAtlanticTestnet.id),
        policyAddress,
        ctx.sender,
        ctx.nonce,
        ctx.gasLimit,
        ctx.maxFeePerGas,
        ctx.target,
        keccak256(ctx.selector),
        validThroughPeriod,
      ]
    )
  );
}

/** abi.encode(uint64 validThroughPeriod, bytes signature) */
export function encodePayerDataVoucher(validThroughPeriod: bigint, signature: Hex): Hex {
  return encodeAbiParameters([{type: 'uint64'}, {type: 'bytes'}], [validThroughPeriod, signature]);
}

export async function signSandboxVoucher(
  ctx: PaymentContextInput,
  validThroughPeriod: bigint
): Promise<Hex> {
  const digest = computeVoucherDigest(SANDBOX_POLICY_ADDRESS, ctx, validThroughPeriod);
  const signature = await sandboxSignerAccount.signMessage({message: {raw: digest}});
  return encodePayerDataVoucher(validThroughPeriod, signature);
}

/** Assumes the caller is ctx.sender, as it is for a native 0x53 transaction. */
export async function evaluateSandboxPolicy(
  state: SandboxPolicyState,
  ctx: PaymentContextInput
): Promise<SimulationResult> {
  const checks: RuleCheckResult[] = [];
  const check = (rule: string, passed: boolean, detail: string) => {
    checks.push({rule, passed, detail});
    return passed;
  };
  const refuse = (reasonCode: number): SimulationResult => ({
    approved: false,
    reasonCode,
    reason: REASON_CODE_LABELS[reasonCode],
    checks,
  });

  if (!check('Policy status', !state.paused, state.paused ? 'Paused by owner' : 'Active')) return refuse(1);

  const entry = state.allowlist.find(
    (e) => e.allowed && e.target.toLowerCase() === ctx.target.toLowerCase()
  );
  if (!check('Target allowlist', Boolean(entry), ctx.target)) return refuse(2);
  const selectorOk = entry!.selectors.some((s) => s.toLowerCase() === ctx.selector.toLowerCase());
  if (!check('Selector allowlist', selectorOk, ctx.selector)) return refuse(3);
  if (!check('Zero value', ctx.value === 0n, `${ctx.value} wei`)) return refuse(13);
  if (
    !check(
      'Gas limit cap',
      ctx.gasLimit > 0n && ctx.gasLimit <= state.maxGasLimit,
      `${ctx.gasLimit} of ${state.maxGasLimit}`
    )
  )
    return refuse(4);
  if (
    !check(
      'Max fee per gas cap',
      ctx.maxFeePerGas <= state.maxFeePerGasCap,
      `${ctx.maxFeePerGas} of ${state.maxFeePerGasCap} wei`
    )
  )
    return refuse(14);

  let voucherHash: Hex | undefined;
  if (state.voucherRequired) {
    const data = ctx.payerData.slice(2);
    const word = (i: number) => BigInt(`0x${data.slice(i * 64, (i + 1) * 64) || '0'}`);
    const wellFormed =
      data.length === 384 && word(0) < 1n << 64n && word(1) === 64n && word(2) === 65n;
    if (!check('Voucher format', wellFormed, wellFormed ? '192 bytes' : 'Missing or malformed')) return refuse(6);
    const validThrough = word(0);
    if (!check('Voucher period', state.currentPeriod <= validThrough, `valid through ${validThrough}`))
      return refuse(7);
    const digest = computeVoucherDigest(SANDBOX_POLICY_ADDRESS, ctx, validThrough);
    if (!check('Voucher unused', !state.usedVouchers[`${ctx.sender.toLowerCase()}:${digest}`], 'single use'))
      return refuse(9);
    let signerOk = false;
    try {
      const recovered = await recoverMessageAddress({
        message: {raw: digest},
        signature: `0x${data.slice(192, 322)}`,
      });
      signerOk = recovered.toLowerCase() === state.voucherSigner.toLowerCase();
    } catch {
      signerOk = false;
    }
    if (!check('Voucher signer', signerOk, state.voucherSigner)) return refuse(8);
    voucherHash = digest;
  }

  const key = ctx.sender.toLowerCase();
  const used = state.usage[key] ?? {calls: 0, spentWei: 0n};
  const callsOk = state.maxCallsPerPeriod === 0 || used.calls < state.maxCallsPerPeriod;
  if (!check('Call quota', callsOk, `${used.calls} used of ${state.maxCallsPerPeriod || 'unlimited'}`))
    return refuse(5);
  const budget = state.budgets[key] ?? state.defaultBudgetWei;
  const reserve = ctx.gasLimit * ctx.maxFeePerGas;
  if (
    !check(
      'Wei budget',
      budget > 0n && used.spentWei + reserve <= budget,
      `reserves ${reserve} of ${budget - used.spentWei} wei left`
    )
  )
    return refuse(15);

  return {approved: true, reasonCode: 0, reason: 'Approved', checks, voucherHash};
}
