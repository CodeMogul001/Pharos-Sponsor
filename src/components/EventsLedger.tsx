import React, {useMemo, useState} from 'react';
import {CheckCircle2, XCircle, RefreshCw, ExternalLink, Search} from 'lucide-react';
import type {PolicyEventRecord} from '../contracts/pharosSponsorPolicy';
import {formatGas, shortAddr} from '../lib/wallet';

interface EventsLedgerProps {
  events: PolicyEventRecord[];
  mode: 'sandbox' | 'onchain';
  loading: boolean;
  onRefresh: () => Promise<void>;
}

type FilterType = 'all' | 'approved' | 'rejected';

export const EventsLedger: React.FC<EventsLedgerProps> = ({
  events,
  mode,
  loading,
  onRefresh,
}) => {
  const [filter, setFilter] = useState<FilterType>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      if (filter !== 'all' && ev.type !== filter) return false;
      if (!q) return true;
      return (
        ev.sender.toLowerCase().includes(q) ||
        ev.target.toLowerCase().includes(q) ||
        ev.selector.toLowerCase().includes(q) ||
        ev.detail.toLowerCase().includes(q)
      );
    });
  }, [events, filter, query]);

  const approvedCount = events.filter((e) => e.type === 'approved').length;
  const rejectedCount = events.filter((e) => e.type === 'rejected').length;

  return (
    <section className="panel-3d rounded-xl overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--ui-border-subtle)] px-6 py-4">
        <div>
          <h2 className="text-base font-semibold text-[var(--ui-text)]">
            Sponsorship Decisions Log
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
            Recent <span className="font-mono">SponsorshipApproved</span> and{' '}
            <span className="font-mono">SponsorshipRejected</span> events ({approvedCount} approved · {rejectedCount} rejected).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--ui-text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter address or selector"
              className="w-48 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] py-1.5 pl-8 pr-3 text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] p-1">
            {(['all', 'approved', 'rejected'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`rounded-md px-3 py-1 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab
                    ? 'bg-[#416EFC] text-white shadow-xs'
                    : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          {mode === 'onchain' && (
            <button
              type="button"
              disabled={loading}
              onClick={onRefresh}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] disabled:opacity-60 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              Refresh
            </button>
          )}
        </div>
      </div>

      {loading ? (
        <div className="divide-y divide-[var(--ui-border-subtle)] px-6 py-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center justify-between py-3.5 animate-pulse">
              <div className="h-4 w-24 rounded bg-[var(--ui-surface-muted)]" />
              <div className="h-4 w-48 rounded bg-[var(--ui-surface-muted)]" />
              <div className="h-4 w-20 rounded bg-[var(--ui-surface-muted)]" />
              <div className="h-4 w-36 rounded bg-[var(--ui-surface-muted)]" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="px-6 py-10 text-center">
          <p className="text-sm font-medium text-[var(--ui-text)]">
            {events.length === 0 ? 'No sponsorship events recorded yet' : 'No matching events'}
          </p>
          <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
            {events.length === 0
              ? 'Submit a simulated or on-chain willPay(PaymentContext) transaction to inspect approval and rejection logs.'
              : 'Clear your search or switch filter tabs to view all recorded events.'}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-muted)] text-[var(--ui-text-muted)]">
                <th className="px-6 py-2.5 font-medium">Outcome</th>
                <th className="px-4 py-2.5 font-medium">Sender</th>
                <th className="px-4 py-2.5 font-medium">Target · Selector</th>
                <th className="px-4 py-2.5 text-right font-medium">Gas Limit</th>
                <th className="px-4 py-2.5 font-medium">Detail</th>
                <th className="px-6 py-2.5 text-right font-medium">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--ui-border-subtle)]">
              {filtered.map((ev) => (
                <tr key={ev.id} className="hover:bg-[var(--ui-surface-muted)] transition-colors">
                  <td className="px-6 py-3 whitespace-nowrap">
                    {ev.type === 'approved' ? (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#22C55E]">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Approved
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 font-medium text-[#EF4444]">
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        Rejected
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono text-[var(--ui-text)] whitespace-nowrap">
                    {shortAddr(ev.sender)}
                  </td>
                  <td className="px-4 py-3 font-mono text-[var(--ui-text-secondary)] whitespace-nowrap">
                    {shortAddr(ev.target)} · <span className="text-[var(--ui-accent-text)]">{ev.selector}</span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[var(--ui-text)] tabular-nums whitespace-nowrap">
                    {formatGas(ev.gasLimit)}
                  </td>
                  <td className="px-4 py-3 text-[var(--ui-text-secondary)] max-w-[280px] truncate" title={ev.detail}>
                    {ev.detail}
                  </td>
                  <td className="px-6 py-3 text-right font-mono text-[var(--ui-text-muted)] tabular-nums whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <span>{new Date(ev.timestamp * 1000).toLocaleTimeString()}</span>
                      {ev.txHash && (
                        <a
                          href={`https://atlantic.pharosscan.xyz/tx/${ev.txHash}`}
                          target="_blank"
                          rel="noreferrer"
                          title="View on Pharos Atlantic Scan"
                          className="text-[var(--ui-accent-text)] hover:opacity-80"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};
