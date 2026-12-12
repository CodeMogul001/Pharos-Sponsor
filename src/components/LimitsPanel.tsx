import React, {useEffect, useState} from 'react';
import {formatEther, formatGwei, isAddress, parseEther, parseGwei, type Address} from 'viem';
import {PauseCircle, PlayCircle, Save} from 'lucide-react';
import {formatGas} from '../lib/wallet';

export interface PolicyLimits {
  maxGasLimit: bigint;
  maxFeePerGasCap: bigint;
  maxCallsPerPeriod: number;
  defaultBudgetWei: bigint;
}

interface LimitsPanelProps extends PolicyLimits {
  currentPeriod: bigint;
  voucherRequired: boolean;
  voucherSigner: Address;
  paused: boolean;
  connectedWallet: Address | null;
  busy: boolean;
  onSaveLimits: (limits: PolicyLimits) => Promise<void>;
  onSetBudget: (account: Address, amountWei: bigint) => Promise<void>;
  onNewPeriod: () => Promise<void>;
  onSaveVoucherConfig: (required: boolean, signer: Address) => Promise<void>;
  onTogglePaused: (nextPaused: boolean) => Promise<void>;
}

export const LimitsPanel: React.FC<LimitsPanelProps> = ({
  maxGasLimit,
  maxFeePerGasCap,
  maxCallsPerPeriod,
  defaultBudgetWei,
  currentPeriod,
  voucherRequired,
  voucherSigner,
  paused,
  connectedWallet,
  busy,
  onSaveLimits,
  onSetBudget,
  onNewPeriod,
  onSaveVoucherConfig,
  onTogglePaused,
}) => {
  const [gasInput, setGasInput] = useState(maxGasLimit.toString());
  const [feeInput, setFeeInput] = useState(formatGwei(maxFeePerGasCap));
  const [callsInput, setCallsInput] = useState(String(maxCallsPerPeriod));
  const [budgetInput, setBudgetInput] = useState(formatEther(defaultBudgetWei));
  const [accountInput, setAccountInput] = useState('');
  const [accountBudgetInput, setAccountBudgetInput] = useState('0.02');
  const [voucherReqInput, setVoucherReqInput] = useState(voucherRequired);
  const [signerInput, setSignerInput] = useState<string>(voucherSigner);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setGasInput(maxGasLimit.toString());
    setFeeInput(formatGwei(maxFeePerGasCap));
    setCallsInput(String(maxCallsPerPeriod));
    setBudgetInput(formatEther(defaultBudgetWei));
  }, [maxGasLimit, maxFeePerGasCap, maxCallsPerPeriod, defaultBudgetWei]);

  useEffect(() => {
    setVoucherReqInput(voucherRequired);
    setSignerInput(voucherSigner);
  }, [voucherRequired, voucherSigner]);

  const handleLimitsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const gas = BigInt(gasInput.replace(/,/g, '').trim());
      const calls = Number(callsInput.trim());
      if (gas <= 0n || !Number.isInteger(calls) || calls < 0) throw new Error('range');
      await onSaveLimits({
        maxGasLimit: gas,
        maxFeePerGasCap: parseGwei(feeInput.trim()),
        maxCallsPerPeriod: calls,
        defaultBudgetWei: parseEther(budgetInput.trim()),
      });
    } catch {
      setErrorMsg('Enter a positive gas cap, a whole number of calls, and numeric fee and budget values.');
    }
  };

  const handleBudgetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const account = accountInput.trim();
    if (!isAddress(account)) {
      setErrorMsg('Enter a valid account address.');
      return;
    }
    try {
      await onSetBudget(account, parseEther(accountBudgetInput.trim()));
    } catch {
      setErrorMsg('Enter a numeric PHRS budget.');
    }
  };

  const handleVoucherSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const addr = signerInput.trim();
    if (!isAddress(addr)) {
      setErrorMsg('Enter a valid signer address (0x000...000 to disable).');
      return;
    }
    await onSaveVoucherConfig(voucherReqInput, addr as Address);
  };

  return (
    <section className="panel-3d rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ui-border-subtle)] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--ui-text)]">
            Caps, Budgets & Voucher Policy
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Protect sponsor PHRS reserves with deterministic caps and optional ECDSA vouchers.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => onTogglePaused(!paused)}
          className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
            paused
              ? 'border-[#16A34A] bg-[#16A34A] text-white hover:bg-[#15803D]'
              : 'border-[var(--ui-border)] bg-[var(--ui-surface-muted)] text-[var(--ui-text)] hover:border-[#EF4444] hover:text-[#EF4444]'
          }`}
        >
          {paused ? (
            <>
              <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Resume Policy
            </>
          ) : (
            <>
              <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Pause Policy
            </>
          )}
        </button>
      </div>

      {errorMsg && (
        <div className="border-b border-[#EF4444]/40 bg-[#EF4444]/15 px-6 py-2.5 text-xs font-medium text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 divide-y divide-[var(--ui-border-subtle)] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        {/* Caps and default quota */}
        <form onSubmit={handleLimitsSubmit} className="flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ui-text)]">Caps & Quotas</h3>
              <span className="font-mono text-xs text-[var(--ui-accent-text)] tabular-nums">
                {formatGas(maxGasLimit)} gas
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
              Per-transaction caps, and what each sender may use per period.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Max gas limit
                <input
                  type="text"
                  value={gasInput}
                  onChange={(e) => setGasInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Max fee (gwei)
                <input
                  type="text"
                  value={feeInput}
                  onChange={(e) => setFeeInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Calls per period
                <input
                  type="text"
                  value={callsInput}
                  onChange={(e) => setCallsInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Default budget (PHRS)
                <input
                  type="text"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
            </div>
            <p className="mt-2 text-xs text-[var(--ui-text-muted)]">
              A default budget of 0 sponsors only accounts you budget. 0 calls means no count limit.
            </p>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="btn-3d-primary mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Update Limits
          </button>
        </form>

        {/* Per-account budgets and periods */}
        <form onSubmit={handleBudgetSubmit} className="flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ui-text)]">Account Budget</h3>
              <span className="font-mono text-xs text-[var(--ui-accent-text)] tabular-nums">
                period {currentPeriod.toString()}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
              Give one account its own budget. 0 blocks it.
            </p>
            <div className="mt-4 space-y-3">
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Account address
                <input
                  type="text"
                  value={accountInput}
                  onChange={(e) => setAccountInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)]">
                Budget (PHRS)
                <input
                  type="text"
                  value={accountBudgetInput}
                  onChange={(e) => setAccountBudgetInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </label>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={onNewPeriod}
              className="mt-3 text-xs font-medium text-[var(--ui-accent-text)] hover:underline disabled:opacity-60 cursor-pointer"
            >
              Start new period (resets call counts and spend)
            </button>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="btn-3d-primary mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Set Budget
          </button>
        </form>

        {/* Rule 4: Voucher Config */}
        <form onSubmit={handleVoucherSubmit} className="flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ui-text)]">Voucher Gate (payerData)</h3>
              <span className="font-mono text-xs text-[#A78BFA]">
                {voucherRequired ? 'Required' : 'Optional'}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
              Verify off-chain ECDSA vouchers encoded in `ctx.payerData`.
            </p>

            <label className="mt-4 flex items-center gap-2.5 text-xs font-medium text-[var(--ui-text)] cursor-pointer">
              <input
                type="checkbox"
                checked={voucherReqInput}
                onChange={(e) => setVoucherReqInput(e.target.checked)}
                className="h-4 w-4 rounded border-[var(--ui-border)] accent-[#416EFC]"
              />
              Require signed voucher on every call
            </label>

            <div className="mt-3">
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-[var(--ui-text-secondary)]">
                  Authorized Signer
                </label>
                {connectedWallet && (
                  <button
                    type="button"
                    onClick={() => setSignerInput(connectedWallet)}
                    className="text-xs font-medium text-[var(--ui-accent-text)] hover:underline cursor-pointer"
                  >
                    Use connected wallet
                  </button>
                )}
              </div>
              <input
                type="text"
                value={signerInput}
                onChange={(e) => setSignerInput(e.target.value)}
                placeholder="0x..."
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[#030819] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(110,226,254,0.2),0_4px_0_#01030A] transition-transform hover:-translate-y-0.5 active:translate-y-0.5 disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Save Voucher Policy
          </button>
        </form>
      </div>
    </section>
  );
};
