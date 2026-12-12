import React, {useState} from 'react';
import {Copy, Check} from 'lucide-react';
import policySolidity from '../../contracts/PharosSponsorPolicy.sol?raw';
import policyTestSolidity from '../../contracts/test/PharosSponsorPolicy.t.sol?raw';
import {PHAROS_SPONSOR_POLICY_ABI} from '../contracts/pharosSponsorPolicy';

const PAYMENT_CONTEXT_FIELDS = [
  {index: '1', name: 'chainId', type: 'uint256', purpose: 'Must match the chain'},
  {index: '2', name: 'sender', type: 'address', purpose: 'Must equal msg.sender, so nobody can spend another quota'},
  {index: '3', name: 'nonce', type: 'uint64', purpose: 'Bound into the voucher'},
  {index: '4', name: 'gasLimit', type: 'uint64', purpose: 'Capped by maxGasLimit'},
  {index: '5', name: 'maxFeePerGas', type: 'uint256', purpose: 'Capped; gasLimit × maxFeePerGas is reserved from the budget'},
  {index: '6', name: 'effectivePriorityFeePerGas', type: 'uint256', purpose: 'Not used by this policy'},
  {index: '7', name: 'calls', type: 'Call[]', purpose: 'Exactly one call: allowlisted target and selector, zero value'},
  {index: '8', name: 'payerData', type: 'bytes', purpose: 'abi.encode(uint64 validThroughPeriod, bytes signature) when vouchers are on'},
];

export const ContractSourcePanel: React.FC = () => {
  const [activeDoc, setActiveDoc] = useState<'contract' | 'tests' | 'abi'>('contract');
  const [copied, setCopied] = useState(false);

  const displayedCode =
    activeDoc === 'contract'
      ? policySolidity
      : activeDoc === 'tests'
        ? policyTestSolidity
        : JSON.stringify(PHAROS_SPONSOR_POLICY_ABI, null, 2);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(displayedCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="space-y-6">
      {/* PaymentContext Reference + Atlantic Deploy Snippet */}
      <section className="panel-3d rounded-xl overflow-hidden">
        <div className="border-b border-[var(--ui-border-subtle)] px-6 py-4">
          <h2 className="text-base font-semibold text-[var(--ui-text)]">
            8-Field PaymentContext Layout & Deployment
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Selector <span className="font-mono">0x1e0cf379</span> · Pharos Atlantic Testnet (Chain ID <span className="font-mono">688689</span> · RPC{' '}
            <span className="font-mono">https://atlantic.dplabs-internal.com</span>).
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-muted)] text-[var(--ui-text-muted)]">
                <th className="px-6 py-2.5 font-medium">#</th>
                <th className="px-4 py-2.5 font-medium">Field</th>
                <th className="px-4 py-2.5 font-medium">Solidity Type</th>
                <th className="px-6 py-2.5 font-medium">Role in willPay(PaymentContext)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ui-border-subtle)]">
              {PAYMENT_CONTEXT_FIELDS.map((row) => (
                <tr key={row.name}>
                  <td className="px-6 py-2.5 font-mono text-[var(--ui-text-muted)] tabular-nums">{row.index}</td>
                  <td className="px-4 py-2.5 font-mono font-medium text-[var(--ui-text)]">{row.name}</td>
                  <td className="px-4 py-2.5 font-mono text-[var(--ui-accent-text)]">{row.type}</td>
                  <td className="px-6 py-2.5 text-[var(--ui-text-secondary)]">{row.purpose}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="border-t border-[var(--ui-border-subtle)] bg-[#030819] px-6 py-4 text-[#EAF1FA]">
          <p className="text-xs font-medium text-[#6EE2FE]">
            Deploy to Pharos Atlantic Testnet
          </p>
          <pre className="mt-2 overflow-x-auto font-mono text-xs leading-relaxed text-[#CBD8EB]">
{`cp .env.example .env          # add testnet keys
npm run deploy -- --broadcast
npm run verify -- --broadcast`}
          </pre>
        </div>
      </section>

      {/* Source Viewer */}
      <section className="panel-3d overflow-hidden rounded-xl bg-[#030819]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#162246] bg-[#060E28] px-6 py-3">
          <div className="flex items-center gap-1 rounded-lg bg-[#0D1633] p-1">
            {(
              [
                {id: 'contract', label: 'PharosSponsorPolicy.sol'},
                {id: 'tests', label: 'PharosSponsorPolicy.t.sol'},
                {id: 'abi', label: 'Contract ABI'},
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveDoc(tab.id)}
                className={`rounded-md px-3 py-1 font-mono text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeDoc === tab.id
                    ? 'bg-[#416EFC] text-white'
                    : 'text-[#94A3B8] hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#243462] bg-[#0D1633] px-3 py-1.5 text-xs font-medium text-[#EAF1FA] hover:border-[#6EE2FE] cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#6EE2FE]" aria-hidden="true" />
                Copied
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                Copy source
              </>
            )}
          </button>
        </div>

        <pre className="max-h-[580px] overflow-auto bg-[#030819] p-6 font-mono text-xs leading-relaxed text-[#EAF1FA]">
          {displayedCode}
        </pre>
      </section>
    </div>
  );
};
