import {
  createPublicClient,
  createWalletClient,
  custom,
  http,
  type Address,
  type WalletClient,
} from 'viem';
import {pharosAtlanticTestnet} from '../contracts/pharosSponsorPolicy';

export interface EthereumProvider {
  request: (args: {method: string; params?: unknown[] | Record<string, unknown>}) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  providers?: EthereumProvider[];
  isMetaMask?: boolean;
  isPhantom?: boolean;
  isZerion?: boolean;
  isRabby?: boolean;
}

export interface EIP6963ProviderInfo {
  uuid: string;
  name: string;
  icon: string;
  rdns: string;
}

export interface EIP6963ProviderDetail {
  info: EIP6963ProviderInfo;
  provider: EthereumProvider;
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

export const publicClient = createPublicClient({
  chain: pharosAtlanticTestnet,
  transport: http('https://atlantic.dplabs-internal.com'),
});

let activeProvider: EthereumProvider | null = null;

export function getActiveProvider(): EthereumProvider | null {
  if (activeProvider) return activeProvider;
  return getFallbackInjectedProvider();
}

export function getFallbackInjectedProvider(): EthereumProvider | null {
  if (typeof window === 'undefined') return null;
  try {
    const eth = window.ethereum;
    if (!eth) return null;
    if (Array.isArray(eth.providers) && eth.providers.length > 0) {
      return eth.providers[0];
    }
    return eth;
  } catch {
    return null;
  }
}

/**
 * Subscribe to EIP-6963 multi-wallet announcements so conflicting browser extensions
 * (MetaMask, Phantom, Zerion, Rabby) can be selected individually without relying
 * on the contested `window.ethereum` global.
 */
export function subscribeEIP6963Providers(
  onUpdate: (providers: EIP6963ProviderDetail[]) => void
): () => void {
  if (typeof window === 'undefined') return () => {};

  const map = new Map<string, EIP6963ProviderDetail>();

  const handleAnnounce = (event: Event) => {
    const customEvent = event as CustomEvent<EIP6963ProviderDetail>;
    const detail = customEvent.detail;
    if (!detail?.info?.uuid || !detail?.provider) return;
    map.set(detail.info.uuid, detail);
    onUpdate(Array.from(map.values()));
  };

  window.addEventListener('eip6963:announceProvider', handleAnnounce);
  try {
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  } catch {
    // Ignore dispatch errors in restricted contexts
  }

  return () => {
    window.removeEventListener('eip6963:announceProvider', handleAnnounce);
  };
}

function formatWalletError(err: unknown): string {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err !== null && 'message' in err
        ? String((err as {message: unknown}).message)
        : String(err);

  if (
    rawMsg.includes('Failed to connect to MetaMask') ||
    rawMsg.includes('Cannot redefine property')
  ) {
    return 'Browser wallet extension could not establish a connection (multiple wallet extensions or embedded frame restrictions can block window.ethereum). Try choosing a specific wallet from the list, opening the app in a standalone tab, or using Sandbox Simulator.';
  }
  if (rawMsg.includes('User rejected') || (err as {code?: number})?.code === 4001) {
    return 'Wallet connection request was rejected.';
  }
  return rawMsg || 'Failed to connect wallet.';
}

export async function connectWithProvider(
  providerOverride?: EthereumProvider
): Promise<{
  address: Address;
  chainId: number;
  walletClient: WalletClient;
  provider: EthereumProvider;
}> {
  const provider = providerOverride ?? getActiveProvider();
  if (!provider) {
    throw new Error(
      'No browser wallet detected. Install MetaMask, Rabby, or another EVM wallet—or continue using Sandbox Simulator.'
    );
  }

  try {
    const accounts = (await provider.request({
      method: 'eth_requestAccounts',
    })) as Address[];

    if (!accounts || accounts.length === 0) {
      throw new Error('No wallet account authorized.');
    }

    const chainHex = (await provider.request({method: 'eth_chainId'})) as string;
    const chainId = parseInt(chainHex, 16);

    activeProvider = provider;

    const walletClient = createWalletClient({
      account: accounts[0],
      chain: pharosAtlanticTestnet,
      transport: custom(provider),
    });

    return {
      address: accounts[0],
      chainId,
      walletClient,
      provider,
    };
  } catch (err: unknown) {
    throw new Error(formatWalletError(err));
  }
}

export async function switchOrAddAtlanticTestnet(): Promise<number> {
  const provider = getActiveProvider();
  if (!provider) {
    throw new Error('No active wallet provider connected.');
  }

  const targetChainHex = `0x${pharosAtlanticTestnet.id.toString(16)}`; // 0xa8231
  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{chainId: targetChainHex}],
    });
  } catch (err: unknown) {
    const code = (err as {code?: number})?.code;
    if (code === 4902) {
      try {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: targetChainHex,
              chainName: pharosAtlanticTestnet.name,
              nativeCurrency: pharosAtlanticTestnet.nativeCurrency,
              rpcUrls: [pharosAtlanticTestnet.rpcUrls.default.http[0]],
              blockExplorerUrls: [pharosAtlanticTestnet.blockExplorers.default.url],
            },
          ],
        });
      } catch (addErr: unknown) {
        throw new Error(formatWalletError(addErr));
      }
    } else {
      throw new Error(formatWalletError(err));
    }
  }

  const chainHex = (await provider.request({method: 'eth_chainId'})) as string;
  return parseInt(chainHex, 16);
}

export function shortAddr(addr: string, start = 6, end = 4): string {
  if (!addr || addr.length < start + end + 2) return addr;
  return `${addr.slice(0, start)}...${addr.slice(-end)}`;
}

export function formatGas(value: bigint | number | string): string {
  const n = typeof value === 'bigint' ? value : BigInt(value || 0);
  return n.toLocaleString('en-US');
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return 'Disabled';
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m`;
  if (seconds < 86400) {
    const h = seconds / 3600;
    return Number.isInteger(h) ? `${h}h` : `${h.toFixed(1)}h`;
  }
  const d = seconds / 86400;
  return Number.isInteger(d) ? `${d}d` : `${d.toFixed(1)}d`;
}
