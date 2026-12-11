import React, {useEffect, useState} from 'react';
import {isAddress, type Address} from 'viem';
import {PauseCircle, PlayCircle, Save} from 'lucide-react';
import {formatDuration, formatGas} from '../lib/wallet';

interface LimitsPanelProps {
  maxGasLimit: bigint;
  rateLimitMaxCalls: number;
  rateLimitWindowSeconds: number;
  voucherRequired: boolean;
  voucherSigner: Address;
  paused: boolean;
  connectedWallet: Address | null;
  busy: boolean;
  onSaveGasCap: (newCap: bigint) => Promise<void>;
  onSaveRateLimit: (maxCalls: number, windowSeconds: number) => Promise<void>;
  onSaveVoucherConfig: (required: boolean, signer: Address) => Promise<void>;
  onTogglePaused: (nextPaused: boolean) => Promise<void>;
}

const GAS_PRESETS = [150_000n, 350_000n, 500_000n, 1_000_000n];
const WINDOW_PRESETS = [
  {label: '1 min', seconds: 60},
  {label: '1 hour', seconds: 3600},
  {label: '24 hours', seconds: 86400},
];

export const LimitsPanel: React.FC<LimitsPanelProps> = ({
  maxGasLimit,
  rateLimitMaxCalls,
  rateLimitWindowSeconds,
  voucherRequired,
  voucherSigner,
  paused,
  connectedWallet,
  busy,
  onSaveGasCap,
  onSaveRateLimit,
  onSaveVoucherConfig,
  onTogglePaused,
}) => {
  const [gasInput, setGasInput] = useState(maxGasLimit.toString());
  const [maxCallsInput, setMaxCallsInput] = useState(rateLimitMaxCalls.toString());
  const [windowInput, setWindowInput] = useState(rateLimitWindowSeconds.toString());
  const [voucherReqInput, setVoucherReqInput] = useState(voucherRequired);
  const [signerInput, setSignerInput] = useState<string>(voucherSigner);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setGasInput(maxGasLimit.toString());
  }, [maxGasLimit]);

  useEffect(() => {
    setMaxCallsInput(rateLimitMaxCalls.toString());
    setWindowInput(rateLimitWindowSeconds.toString());
  }, [rateLimitMaxCalls, rateLimitWindowSeconds]);

  useEffect(() => {
    setVoucherReqInput(voucherRequired);
    setSignerInput(voucherSigner);
  }, [voucherRequired, voucherSigner]);

  const handleGasSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const parsed = BigInt(gasInput.replace(/,/g, '').trim());
      if (parsed <= 0n) {
        setErrorMsg('Gas limit cap must be greater than 0.');
        return;
      }
      await onSaveGasCap(parsed);
    } catch {
      setErrorMsg('Enter a valid integer gas cap.');
    }
  };

  const handleRateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const maxCalls = Number(maxCallsInput.trim());
    const windowSec = Number(windowInput.trim());
    if (!Number.isInteger(maxCalls) || maxCalls < 0) {
      setErrorMsg('Max calls must be a non-negative integer (0 disables rate limiting).');
      return;
    }
    if (!Number.isInteger(windowSec) || windowSec < 0 || (maxCalls > 0 && windowSec === 0)) {
      setErrorMsg('Window duration must be > 0 seconds when rate limiting is enabled.');
      return;
    }
    await onSaveRateLimit(maxCalls, windowSec);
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
            Quota, Rate Limits & Voucher Policy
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
        {/* Rule 2: Gas Cap */}
        <form onSubmit={handleGasSubmit} className="flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ui-text)]">Per-Call Gas Limit Cap</h3>
              <span className="font-mono text-xs text-[var(--ui-accent-text)] tabular-nums">
                {formatGas(maxGasLimit)} gas
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
              Rejects any type-0x53 transaction requesting more than `maxGasLimit`.
            </p>

            <div className="mt-4">
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                Max Gas Limit (units)
              </label>
              <input
                type="text"
                value={gasInput}
                onChange={(e) => setGasInput(e.target.value)}
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-sm text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
              />
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {GAS_PRESETS.map((preset) => (
                <button
                  key={preset.toString()}
                  type="button"
                  onClick={() => setGasInput(preset.toString())}
                  className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 font-mono text-xs text-[var(--ui-text-secondary)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
                >
                  {Number(preset) / 1000}k
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="btn-3d-primary mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Update Gas Cap
          </button>
        </form>

        {/* Rule 3: Rate Limit */}
        <form onSubmit={handleRateSubmit} className="flex flex-col justify-between p-6">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--ui-text)]">Address Rate Limit</h3>
              <span className="font-mono text-xs text-[var(--ui-accent-text)] tabular-nums">
                {rateLimitMaxCalls === 0
                  ? 'Disabled'
                  : `${rateLimitMaxCalls} / ${formatDuration(rateLimitWindowSeconds)}`}
              </span>
            </div>
            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
              Caps sponsored calls per sender inside a fixed tumbling time window.
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                  Max Calls
                </label>
                <input
                  type="number"
                  min={0}
                  value={maxCallsInput}
                  onChange={(e) => setMaxCallsInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-sm text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                  Window (sec)
                </label>
                <input
                  type="number"
                  min={0}
                  value={windowInput}
                  onChange={(e) => setWindowInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-sm text-[var(--ui-text)] tabular-nums focus:border-[#416EFC] focus:outline-none"
                />
              </div>
            </div>

            <div className="mt-2.5 flex flex-wrap gap-2">
              {WINDOW_PRESETS.map((p) => (
                <button
                  key={p.seconds}
                  type="button"
                  onClick={() => setWindowInput(String(p.seconds))}
                  className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs text-[var(--ui-text-secondary)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setMaxCallsInput('0')}
                className="rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 text-xs text-[var(--ui-text-muted)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] cursor-pointer"
              >
                Disable
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="btn-3d-primary mt-5 inline-flex items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" aria-hidden="true" />
            Update Rate Limit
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
