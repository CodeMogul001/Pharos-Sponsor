import React from 'react';
import {Wallet, AlertTriangle} from 'lucide-react';
import {pharosAtlanticTestnet} from '../contracts/pharosSponsorPolicy';
import {shortAddr} from '../lib/wallet';

export type ActiveTab = 'overview' | 'rules' | 'simulator' | 'contract';

interface TopBarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  walletAddress: string | null;
  walletChainId: number | null;
  connecting: boolean;
  onConnectWallet: () => void;
  onSwitchNetwork: () => void;
}

const NAV_ITEMS: {id: ActiveTab; label: string}[] = [
  {id: 'overview', label: 'Overview'},
  {id: 'rules', label: 'Policy Rules'},
  {id: 'simulator', label: 'Tx Simulator'},
  {id: 'contract', label: 'Contract Source'},
];

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onTabChange,
  walletAddress,
  walletChainId,
  connecting,
  onConnectWallet,
  onSwitchNetwork,
}) => {
  const isWrongChain =
    walletAddress !== null &&
    walletChainId !== null &&
    walletChainId !== pharosAtlanticTestnet.id;

  return (
    <header className="sticky top-0 z-30 border-b border-[var(--ui-border)] bg-[var(--ui-surface)] shadow-[0_8px_24px_-12px_rgba(3,8,25,0.65)]">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-8 px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => onTabChange('overview')}
          className="text-left text-base font-semibold tracking-tight text-[var(--ui-text)] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#416EFC]"
        >
          Pharos Sponsor
        </button>

        <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
          {NAV_ITEMS.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onTabChange(item.id)}
                className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#416EFC] ${
                  active
                    ? 'text-[var(--ui-accent-text)]'
                    : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                }`}
              >
                {item.label}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[15px] h-0.5 bg-[#416EFC] shadow-[0_0_8px_rgba(110,226,254,0.6)]"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          {isWrongChain ? (
            <button
              type="button"
              onClick={onSwitchNetwork}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[#030819] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(110,226,254,0.25),0_4px_12px_rgba(3,8,25,0.45)] transition-transform hover:-translate-y-0.5 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#416EFC]"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-[#6EE2FE]" aria-hidden="true" />
              Switch to Atlantic
            </button>
          ) : walletAddress ? (
            <button
              type="button"
              onClick={onConnectWallet}
              title={walletAddress}
              className="inline-flex items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-4 py-2 font-mono text-xs font-medium text-[var(--ui-text)] shadow-[inset_0_1px_0_rgba(255,255,255,0.12)] transition-colors hover:border-[#416EFC] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#416EFC]"
            >
              <Wallet className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" aria-hidden="true" />
              {shortAddr(walletAddress)}
            </button>
          ) : (
            <button
              type="button"
              disabled={connecting}
              onClick={onConnectWallet}
              className="btn-3d-primary inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6EE2FE]"
            >
              <Wallet className="h-3.5 w-3.5" aria-hidden="true" />
              {connecting ? 'Connecting...' : 'Connect Wallet'}
            </button>
          )}
        </div>
      </div>

      {/* Mobile navigation strip */}
      <nav
        className="flex md:hidden items-center gap-4 overflow-x-auto border-t border-[var(--ui-border-subtle)] px-4 py-2"
        aria-label="Mobile navigation"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              className={`py-1 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                active ? 'text-[var(--ui-accent-text)]' : 'text-[var(--ui-text-muted)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
};
