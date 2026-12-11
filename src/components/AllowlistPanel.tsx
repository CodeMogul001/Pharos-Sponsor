import React, {useState} from 'react';
import {isAddress, toFunctionSelector, type Address, type Hex} from 'viem';
import {Plus, Trash2, ShieldCheck, ShieldOff} from 'lucide-react';
import type {TargetAllowlistEntry} from '../contracts/pharosSponsorPolicy';
import {shortAddr} from '../lib/wallet';

interface AllowlistPanelProps {
  allowlist: TargetAllowlistEntry[];
  targetLabels: Record<string, string>;
  selectorLabels: Record<string, string>;
  busy: boolean;
  onAddTargetWithSelector: (target: Address, selector: Hex | null, label?: string, selectorSig?: string) => Promise<void>;
  onToggleTarget: (target: Address, allowed: boolean) => Promise<void>;
  onAddSelector: (target: Address, selector: Hex, sigLabel?: string) => Promise<void>;
  onRemoveSelector: (target: Address, selector: Hex) => Promise<void>;
}

const COMMON_SELECTORS = [
  {sig: 'transfer(address,uint256)', selector: '0xa9059cbb'},
  {sig: 'mint(address,uint256)', selector: '0x40c10f19'},
  {sig: 'claim()', selector: '0x4e71d92d'},
  {sig: 'increment()', selector: '0xd09de08a'},
];

export const AllowlistPanel: React.FC<AllowlistPanelProps> = ({
  allowlist,
  targetLabels,
  selectorLabels,
  busy,
  onAddTargetWithSelector,
  onToggleTarget,
  onAddSelector,
  onRemoveSelector,
}) => {
  const [targetInput, setTargetInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [selectorInput, setSelectorInput] = useState('');
  const [signatureHelper, setSignatureHelper] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [inlineSelectorTarget, setInlineSelectorTarget] = useState<string | null>(null);
  const [inlineSelectorValue, setInlineSelectorValue] = useState('');

  const handleSignatureHelperChange = (val: string) => {
    setSignatureHelper(val);
    const trimmed = val.trim();
    if (trimmed.includes('(') && trimmed.endsWith(')')) {
      try {
        const computed = toFunctionSelector(trimmed);
        setSelectorInput(computed);
        setFormError(null);
      } catch {
        // Ignore partial signature while typing
      }
    }
  };

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const addr = targetInput.trim();
    if (!isAddress(addr)) {
      setFormError('Enter a valid 20-byte contract address (0x...).');
      return;
    }

    let sel: Hex | null = null;
    const rawSel = selectorInput.trim();
    if (rawSel.length > 0) {
      if (!/^0x[0-9a-fA-F]{8}$/.test(rawSel)) {
        setFormError('Function selector must be 4 bytes in hex (e.g. 0xa9059cbb).');
        return;
      }
      sel = rawSel.toLowerCase() as Hex;
    }

    await onAddTargetWithSelector(
      addr as Address,
      sel,
      labelInput.trim() || undefined,
      signatureHelper.trim() || undefined
    );
    setTargetInput('');
    setLabelInput('');
    setSelectorInput('');
    setSignatureHelper('');
  };

  const handleInlineAddSelector = async (target: Address) => {
    setFormError(null);
    let raw = inlineSelectorValue.trim();
    let sigLabel: string | undefined;

    if (raw.includes('(') && raw.endsWith(')')) {
      try {
        sigLabel = raw;
        raw = toFunctionSelector(raw);
      } catch {
        setFormError('Could not compute selector from function signature.');
        return;
      }
    }

    if (!/^0x[0-9a-fA-F]{8}$/.test(raw)) {
      setFormError('Enter a 4-byte hex selector (0x12345678) or full signature like claim().');
      return;
    }

    await onAddSelector(target, raw.toLowerCase() as Hex, sigLabel);
    setInlineSelectorTarget(null);
    setInlineSelectorValue('');
  };

  return (
    <section className="panel-3d rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ui-border-subtle)] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--ui-text)]">
            Target & Selector Allowlist
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Only calls targeting an approved contract and 4-byte selector pass Rule 1.
          </p>
        </div>
        <span className="font-mono text-xs text-[var(--ui-text-muted)] tabular-nums">
          {allowlist.filter((a) => a.allowed).length} active targets
        </span>
      </div>

      {/* Add Target / Selector Form */}
      <form
        onSubmit={handleAddEntry}
        className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-muted)] px-6 py-4"
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <div className="md:col-span-4">
            <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
              Target Contract Address
            </label>
            <input
              type="text"
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              placeholder="0x71C7656EC7ab88b098defB751B7401B5f6d8976F"
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none"
            />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
              Function Signature (optional)
            </label>
            <input
              type="text"
              value={signatureHelper}
              onChange={(e) => handleSignatureHelperChange(e.target.value)}
              placeholder="mint(address,uint256)"
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none"
            />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
              4-Byte Selector
            </label>
            <input
              type="text"
              value={selectorInput}
              onChange={(e) => setSelectorInput(e.target.value)}
              placeholder="0x40c10f19"
              className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 font-mono text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none"
            />
          </div>
          <div className="md:col-span-3 flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-[var(--ui-text-secondary)] mb-1">
                Label (local note)
              </label>
              <input
                type="text"
                value={labelInput}
                onChange={(e) => setLabelInput(e.target.value)}
                placeholder="NFT Mint"
                className="w-full rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-2 text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="btn-3d-primary inline-flex h-[34px] items-center gap-1.5 rounded-lg px-4 text-xs font-medium disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Allow
            </button>
          </div>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-[var(--ui-text-muted)]">
          <span>Quick selectors:</span>
          {COMMON_SELECTORS.map((item) => (
            <button
              key={item.selector}
              type="button"
              onClick={() => {
                setSignatureHelper(item.sig);
                setSelectorInput(item.selector);
              }}
              className="font-mono text-[var(--ui-accent-text)] hover:opacity-80 underline-offset-2 hover:underline cursor-pointer"
            >
              {item.sig} ({item.selector})
            </button>
          ))}
        </div>

        {formError && (
          <p className="mt-2 text-xs font-medium text-[#EF4444]">{formError}</p>
        )}
      </form>

      {/* Allowlist Table */}
      {allowlist.length === 0 ? (
        <div className="px-6 py-10 text-center">
          <p className="text-sm font-medium text-[var(--ui-text)]">No contracts allowlisted yet</p>
          <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
            Add a target contract address and at least one 4-byte function selector above to enable sponsorship.
          </p>
        </div>
      ) : (
        <div className="divide-y divide-[var(--ui-border-subtle)]">
          {allowlist.map((entry) => {
            const label = targetLabels[entry.target.toLowerCase()];
            const isAddingHere = inlineSelectorTarget === entry.target;

            return (
              <div
                key={entry.target}
                className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-mono text-sm font-medium text-[var(--ui-text)]">
                      {entry.target}
                    </span>
                    {label && (
                      <span className="text-xs text-[var(--ui-text-muted)]">· {label}</span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        entry.allowed ? 'text-[#22C55E]' : 'text-[#EF4444]'
                      }`}
                    >
                      {entry.allowed ? (
                        <>
                          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                          Allowed
                        </>
                      ) : (
                        <>
                          <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                          Revoked
                        </>
                      )}
                    </span>
                  </div>

                  {/* Selectors list */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <span className="text-xs text-[var(--ui-text-muted)]">Selectors:</span>
                    {entry.selectors.length === 0 ? (
                      <span className="text-xs text-[var(--ui-text-muted)]">None configured</span>
                    ) : (
                      entry.selectors.map((sel) => {
                        const sigName = selectorLabels[sel.toLowerCase()];
                        return (
                          <span
                            key={sel}
                            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1 font-mono text-xs text-[var(--ui-text)] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                          >
                            <span>{sel}</span>
                            {sigName && (
                              <span className="text-[var(--ui-text-muted)]">{sigName}</span>
                            )}
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onRemoveSelector(entry.target, sel)}
                              title={`Remove selector ${sel}`}
                              aria-label={`Remove selector ${sel} from ${shortAddr(entry.target)}`}
                              className="ml-0.5 text-[var(--ui-text-muted)] hover:text-[#EF4444] disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </span>
                        );
                      })
                    )}

                    {isAddingHere ? (
                      <div className="inline-flex items-center gap-1.5">
                        <input
                          type="text"
                          value={inlineSelectorValue}
                          onChange={(e) => setInlineSelectorValue(e.target.value)}
                          placeholder="0x... or fn()"
                          className="w-36 rounded-md border border-[#416EFC] bg-[var(--ui-input-bg)] px-2.5 py-1 font-mono text-xs text-[var(--ui-text)] focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleInlineAddSelector(entry.target)}
                          className="rounded-md bg-[#416EFC] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#3158D8] cursor-pointer"
                        >
                          Add
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setInlineSelectorTarget(null);
                            setInlineSelectorValue('');
                          }}
                          className="rounded-md px-2 py-1 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setInlineSelectorTarget(entry.target);
                          setInlineSelectorValue('');
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ui-accent-text)] hover:opacity-80 cursor-pointer"
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                        Add selector
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onToggleTarget(entry.target, !entry.allowed)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60 ${
                      entry.allowed
                        ? 'border-[var(--ui-border)] bg-[var(--ui-surface-muted)] text-[var(--ui-text)] hover:border-[#EF4444] hover:text-[#EF4444]'
                        : 'border-[#416EFC] bg-[#416EFC] text-white hover:bg-[#3158D8]'
                    }`}
                  >
                    {entry.allowed ? 'Revoke Target' : 'Re-enable Target'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
