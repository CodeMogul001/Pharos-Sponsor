import React, {useState} from 'react';
import {isAddress, type Address, type Hex} from 'viem';
import {CheckCircle2, XCircle, Play, KeyRound, FlaskConical, Code2} from 'lucide-react';
import type {PaymentContextInput, TargetAllowlistEntry} from '../contracts/pharosSponsorPolicy';
import type {SimulationResult} from '../lib/sandboxPolicy';
import {DEFAULT_DEMO_TARGETS, SANDBOX_POLICY_ADDRESS} from '../lib/sandboxPolicy';

interface TransactionSimulatorProps {
  mode: 'sandbox' | 'onchain';
  policyAddress: Address;
  allowlist: TargetAllowlistEntry[];
  maxGasLimit: bigint;
  connectedWallet: Address | null;
  busy: boolean;
  lastResult: SimulationResult | null;
  onDryRun: (ctx: PaymentContextInput) => Promise<void>;
  onSubmitWillPay: (ctx: PaymentContextInput) => Promise<void>;
  onGenerateVoucher: (
    ctx: Pick<PaymentContextInput, 'sender' | 'target' | 'selector' | 'gasLimit' | 'nonce'>
  ) => Promise<Hex>;
}

export const TransactionSimulator: React.FC<TransactionSimulatorProps> = ({
  mode,
  policyAddress,
  allowlist,
  maxGasLimit,
  connectedWallet,
  busy,
  lastResult,
  onDryRun,
  onSubmitWillPay,
  onGenerateVoucher,
}) => {
  const defaultTarget =
    allowlist.find((a) => a.allowed)?.target ?? DEFAULT_DEMO_TARGETS.counterContract;
  const defaultSelector =
    allowlist.find((a) => a.allowed)?.selectors[0] ?? ('0xd09de08a' as Hex);

  const [sender, setSender] = useState<string>(
    connectedWallet ?? '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
  );
  const [target, setTarget] = useState<string>(defaultTarget);
  const [selector, setSelector] = useState<string>(defaultSelector);
  const [gasLimit, setGasLimit] = useState<string>('180000');
  const [maxFeePerGas, setMaxFeePerGas] = useState<string>('1000000000');
  const [valueWei, setValueWei] = useState<string>('0');
  const [nonce, setNonce] = useState<string>('1');
  const [payerData, setPayerData] = useState<string>('0x');
  const [validationError, setValidationError] = useState<string | null>(null);
  const [showJsonPayload, setShowJsonPayload] = useState(false);

  const buildContext = (): PaymentContextInput | null => {
    setValidationError(null);
    if (!isAddress(sender.trim())) {
      setValidationError('Sender must be a valid 0x address.');
      return null;
    }
    if (!isAddress(target.trim())) {
      setValidationError('Target must be a valid 0x address.');
      return null;
    }
    if (!/^0x[0-9a-fA-F]{8}$/.test(selector.trim())) {
      setValidationError('Selector must be a 4-byte hex value (e.g. 0xd09de08a).');
      return null;
    }
    if (payerData.trim() !== '0x' && !/^0x([0-9a-fA-F]{2})*$/.test(payerData.trim())) {
      setValidationError('payerData must be even-length hex bytes (e.g. 0x or 0x...).');
      return null;
    }

    try {
      return {
        sender: sender.trim() as Address,
        target: target.trim() as Address,
        selector: selector.trim().toLowerCase() as Hex,
        gasLimit: BigInt(gasLimit.trim() || '0'),
        maxFeePerGas: BigInt(maxFeePerGas.trim() || '0'),
        value: BigInt(valueWei.trim() || '0'),
        nonce: BigInt(nonce.trim() || '0'),
        payerData: (payerData.trim() || '0x') as Hex,
      };
    } catch {
      setValidationError('Gas limit, fee, value, and nonce must be valid integers.');
      return null;
    }
  };

  const applyBoundaryPreset = (
    preset: 'valid' | 'bad-selector' | 'over-gas' | 'unlisted-target'
  ) => {
    const activeEntry = allowlist.find((a) => a.allowed);
    const activeTarget = activeEntry?.target ?? DEFAULT_DEMO_TARGETS.counterContract;
    const activeSel = activeEntry?.selectors[0] ?? '0xd09de08a';

    if (preset === 'valid') {
      setTarget(activeTarget);
      setSelector(activeSel);
      setGasLimit((maxGasLimit > 1000n ? maxGasLimit - 1000n : maxGasLimit).toString());
    } else if (preset === 'bad-selector') {
      setTarget(activeTarget);
      setSelector('0xdeadbeef');
      setGasLimit('180000');
    } else if (preset === 'over-gas') {
      setTarget(activeTarget);
      setSelector(activeSel);
      setGasLimit((maxGasLimit + 1n).toString());
    } else if (preset === 'unlisted-target') {
      setTarget('0x000000000000000000000000000000000000dEaD');
      setSelector(activeSel);
      setGasLimit('180000');
    }
  };

  const handleGenerateVoucher = async () => {
    const ctx = buildContext();
    if (!ctx) return;
    try {
      const encoded = await onGenerateVoucher({
        sender: ctx.sender,
        target: ctx.target,
        selector: ctx.selector,
        gasLimit: ctx.gasLimit,
        nonce: ctx.nonce,
      });
      setPayerData(encoded);
    } catch (err: unknown) {
      setValidationError(err instanceof Error ? err.message : 'Failed to sign voucher.');
    }
  };

  const handleDryRun = async () => {
    const ctx = buildContext();
    if (!ctx) return;
    await onDryRun(ctx);
  };

  const handleSubmit = async () => {
    const ctx = buildContext();
    if (!ctx) return;
    await onSubmitWillPay(ctx);
    setNonce((prev) => {
      try {
        return (BigInt(prev) + 1n).toString();
      } catch {
        return '1';
      }
    });
  };

  return (
    <section className="panel-3d rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ui-border-subtle)] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--ui-text)]">
            Type-0x53 Sponsored Transaction Simulator
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Construct an 8-field <span className="font-mono">PaymentContext</span> and run{' '}
            <span className="font-mono">previewWillPay</span> or submit{' '}
            <span className="font-mono">willPay(ctx)</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-[var(--ui-text-muted)]">Boundary presets:</span>
          <button
            type="button"
            onClick={() => applyBoundaryPreset('valid')}
            className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
          >
            Valid Call
          </button>
          <button
            type="button"
            onClick={() => applyBoundaryPreset('bad-selector')}
            className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
          >
            Bad Selector
          </button>
          <button
            type="button"
            onClick={() => applyBoundaryPreset('over-gas')}
            className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
          >
            Gas Cap + 1
          </button>
          <button
            type="button"
            onClick={() => applyBoundaryPreset('unlisted-target')}
            className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
          >
            Unlisted Target
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Left: 8-field PaymentContext Form */}
        <div className="p-6 lg:col-span-7 lg:border-r lg:border-[var(--ui-border-subtle)]">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-[var(--ui-text-secondary)]">
                  1. sender (address)
                </label>
                {connectedWallet && (
                  <button
                    type="button"
                    onClick={() => setSender(connectedWallet)}
                    className="text-xs font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer"
                  >
                    Fill connected wallet
                  </button>
                )}
              </div>
              <input
                type="text"
                value={sender}
                onChange={(e) => setSender(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                2. target (address)
              </label>
              <input
                type="text"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                3. selector (bytes4)
              </label>
              <input
                type="text"
                value={selector}
                onChange={(e) => setSelector(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                4. gasLimit (uint256)
              </label>
              <input
                type="text"
                value={gasLimit}
                onChange={(e) => setGasLimit(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                5. maxFeePerGas (wei)
              </label>
              <input
                type="text"
                value={maxFeePerGas}
                onChange={(e) => setMaxFeePerGas(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                6. value (wei)
              </label>
              <input
                type="text"
                value={valueWei}
                onChange={(e) => setValueWei(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                7. nonce (uint256)
              </label>
              <input
                type="text"
                value={nonce}
                onChange={(e) => setNonce(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-[var(--ui-text-secondary)]">
                  8. payerData (bytes · optional ECDSA voucher)
                </label>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={handleGenerateVoucher}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#A78BFA] hover:underline cursor-pointer"
                  >
                    <KeyRound className="h-3 w-3" aria-hidden="true" />
                    Sign voucher
                  </button>
                  {payerData !== '0x' && (
                    <button
                      type="button"
                      onClick={() => setPayerData('0x')}
                      className="text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
              <textarea
                rows={2}
                value={payerData}
                onChange={(e) => setPayerData(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>
          </div>

          {validationError && (
            <p className="mt-3 text-xs font-medium text-[#EF4444]">{validationError}</p>
          )}

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={handleDryRun}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-4 py-2 text-xs font-medium text-[var(--ui-text)] transition-colors hover:border-[#416EFC] disabled:opacity-60 cursor-pointer"
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              Dry-Run (previewWillPay)
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={handleSubmit}
              className="btn-3d-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              {mode === 'onchain' ? 'Submit willPay() On-Chain' : 'Execute willPay() in Sandbox'}
            </button>

            <button
              type="button"
              onClick={() => setShowJsonPayload((v) => !v)}
              className="ml-auto inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
            >
              <Code2 className="h-3.5 w-3.5" aria-hidden="true" />
              {showJsonPayload ? 'Hide tx payload' : 'Inspect 0x53 payload'}
            </button>
          </div>

          {showJsonPayload && (
            <pre className="mt-4 overflow-x-auto rounded-lg border border-[var(--ui-border)] bg-[#030819] p-4 font-mono text-xs leading-relaxed text-[#EAF1FA]">
              {JSON.stringify(
                {
                  type: '0x53',
                  chainId: 688689,
                  policyContract:
                    mode === 'onchain' ? policyAddress : SANDBOX_POLICY_ADDRESS,
                  paymentContext: {
                    sender,
                    target,
                    selector,
                    gasLimit,
                    maxFeePerGas,
                    value: valueWei,
                    nonce,
                    payerData,
                  },
                },
                null,
                2
              )}
            </pre>
          )}
        </div>

        {/* Right: Rule-by-rule evaluation */}
        <div className="bg-[var(--ui-surface-muted)] p-6 lg:col-span-5">
          <h3 className="text-sm font-semibold text-[var(--ui-text)]">Policy Evaluation Trace</h3>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Inspects every rule in exact contract execution order.
          </p>

          {!lastResult ? (
            <div className="mt-6 rounded-lg border border-dashed border-[var(--ui-border)] bg-[var(--ui-input-bg)] p-6 text-center">
              <p className="text-xs font-medium text-[var(--ui-text)]">No simulation run yet</p>
              <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                Choose a boundary preset or click Dry-Run to evaluate <span className="font-mono">willPay(PaymentContext)</span>.
              </p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div
                className={`flex items-center justify-between rounded-lg border px-4 py-3 ${
                  lastResult.approved
                    ? 'border-[#22C55E]/40 bg-[#16A34A]/15 text-[#4ADE80]'
                    : 'border-[#EF4444]/40 bg-[#DC2626]/15 text-[#F87171]'
                }`}
              >
                <div className="flex items-center gap-2">
                  {lastResult.approved ? (
                    <CheckCircle2 className="h-4 w-4 text-[#22C55E]" aria-hidden="true" />
                  ) : (
                    <XCircle className="h-4 w-4 text-[#EF4444]" aria-hidden="true" />
                  )}
                  <span className="text-xs font-semibold">
                    {lastResult.approved ? 'willPay() -> true' : 'willPay() -> false'}
                  </span>
                </div>
                <span className="font-mono text-xs">
                  Code {lastResult.reasonCode} · {lastResult.reason}
                </span>
              </div>

              <div className="divide-y divide-[var(--ui-border-subtle)] rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)]">
                {lastResult.checks.map((chk) => (
                  <div key={chk.rule} className="flex items-start gap-2.5 px-4 py-3">
                    {chk.passed ? (
                      <CheckCircle2
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#22C55E]"
                        aria-hidden="true"
                      />
                    ) : (
                      <XCircle
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#EF4444]"
                        aria-hidden="true"
                      />
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[var(--ui-text)]">{chk.rule}</p>
                      <p className="mt-0.5 font-mono text-[11px] text-[var(--ui-text-muted)] break-all">
                        {chk.detail}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
