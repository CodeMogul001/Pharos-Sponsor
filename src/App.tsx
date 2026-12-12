import {useCallback, useEffect, useState} from 'react';
import {
  formatEther,
  isAddress,
  type Address,
  type Hex,
  type WalletClient,
} from 'viem';
import {ArrowRight, RotateCcw, Eye, EyeOff} from 'lucide-react';
import {
  PHAROS_SPONSOR_POLICY_ABI,
  REASON_CODE_LABELS,
  pharosAtlanticTestnet,
  toPaymentContext,
  type PaymentContextInput,
  type PolicyEventRecord,
  type TargetAllowlistEntry,
} from './contracts/pharosSponsorPolicy';
import {
  SANDBOX_POLICY_ADDRESS,
  computeVoucherDigest,
  createInitialSandboxState,
  encodePayerDataVoucher,
  evaluateSandboxPolicy,
  signSandboxVoucher,
  type SandboxPolicyState,
  type SimulationResult,
} from './lib/sandboxPolicy';
import {
  connectWithProvider,
  formatGas,
  publicClient,
  shortAddr,
  subscribeEIP6963Providers,
  switchOrAddAtlanticTestnet,
  type EIP6963ProviderDetail,
  type EthereumProvider,
} from './lib/wallet';
import {TopBar, type ActiveTab} from './components/TopBar';
import {AllowlistPanel} from './components/AllowlistPanel';
import {LimitsPanel, type PolicyLimits} from './components/LimitsPanel';
import {EventsLedger} from './components/EventsLedger';
import {TransactionSimulator} from './components/TransactionSimulator';
import {ContractSourcePanel} from './components/ContractSourcePanel';
import {PharosThreeBackground} from './components/PharosThreeBackground';

interface OnChainPolicyState {
  address: Address;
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
  events: PolicyEventRecord[];
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mode, setMode] = useState<'sandbox' | 'onchain'>('sandbox');
  const [inspect3D, setInspect3D] = useState(false);

  // Wallet state
  const [walletAddress, setWalletAddress] = useState<Address | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletClient, setWalletClient] = useState<WalletClient | null>(null);
  const [connectedProvider, setConnectedProvider] = useState<EthereumProvider | null>(null);
  const [discoveredWallets, setDiscoveredWallets] = useState<EIP6963ProviderDetail[]>([]);
  const [showWalletPicker, setShowWalletPicker] = useState(false);
  const [connecting, setConnecting] = useState(false);

  // Contract address input for On-Chain mode
  const [contractInput, setContractInput] = useState('');
  const [onChainState, setOnChainState] = useState<OnChainPolicyState | null>(null);
  const [loadingChain, setLoadingChain] = useState(false);

  // Sandbox state
  const [sandbox, setSandbox] = useState<SandboxPolicyState>(() =>
    createInitialSandboxState()
  );

  // Action & Feedback state
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{
    kind: 'info' | 'error';
    text: string;
  } | null>(null);
  const [lastSimResult, setLastSimResult] = useState<SimulationResult | null>(null);

  // Discover EIP-6963 wallet extensions safely without touching contested window.ethereum
  useEffect(() => {
    return subscribeEIP6963Providers((providers) => {
      setDiscoveredWallets(providers);
    });
  }, []);

  // Listen for account / chain changes on the actively connected provider only
  useEffect(() => {
    if (!connectedProvider?.on || !connectedProvider?.removeListener) return;

    const handleAccountsChanged = (accounts: unknown) => {
      const list = Array.isArray(accounts) ? (accounts as Address[]) : [];
      if (list.length === 0) {
        setWalletAddress(null);
        setWalletClient(null);
        setConnectedProvider(null);
      } else {
        setWalletAddress(list[0]);
      }
    };

    const handleChainChanged = (chainHex: unknown) => {
      if (typeof chainHex === 'string') {
        setWalletChainId(parseInt(chainHex, 16));
      }
    };

    try {
      connectedProvider.on('accountsChanged', handleAccountsChanged);
      connectedProvider.on('chainChanged', handleChainChanged);
    } catch {
      // Ignore listener errors from restricted extension proxies
    }
    return () => {
      try {
        connectedProvider.removeListener?.('accountsChanged', handleAccountsChanged);
        connectedProvider.removeListener?.('chainChanged', handleChainChanged);
      } catch {
        // Ignore cleanup errors
      }
    };
  }, [connectedProvider]);

  const connectSelectedProvider = async (
    provider?: EthereumProvider,
    walletLabel?: string
  ) => {
    setConnecting(true);
    setFeedback(null);
    try {
      const res = await connectWithProvider(provider);
      setWalletAddress(res.address);
      setWalletChainId(res.chainId);
      setWalletClient(res.walletClient);
      setConnectedProvider(res.provider);
      setShowWalletPicker(false);

      if (res.chainId !== pharosAtlanticTestnet.id) {
        setFeedback({
          kind: 'info',
          text: `${walletLabel ? `${walletLabel} connected` : 'Wallet connected'} on chain ${res.chainId}. Click "Switch to Atlantic" to target Pharos Atlantic Testnet (688689).`,
        });
      } else {
        setFeedback({
          kind: 'info',
          text: `Connected ${shortAddr(res.address)}${walletLabel ? ` via ${walletLabel}` : ''} on Pharos Atlantic Testnet.`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to connect wallet.',
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleConnectWallet = async () => {
    if (discoveredWallets.length > 1) {
      setShowWalletPicker((prev) => !prev);
      return;
    }
    if (discoveredWallets.length === 1) {
      await connectSelectedProvider(
        discoveredWallets[0].provider,
        discoveredWallets[0].info.name
      );
      return;
    }
    await connectSelectedProvider();
  };

  const handleSwitchNetwork = async () => {
    setFeedback(null);
    try {
      const chainId = await switchOrAddAtlanticTestnet();
      setWalletChainId(chainId);
      const res = await connectWithProvider(connectedProvider ?? undefined);
      setWalletClient(res.walletClient);
      setFeedback({
        kind: 'info',
        text: 'Switched to Pharos Atlantic Testnet (Chain ID 688689).',
      });
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Network switch cancelled.',
      });
    }
  };

  const loadOnChainPolicy = useCallback(async (address: Address) => {
    setLoadingChain(true);
    setFeedback(null);
    try {
      const [
        owner,
        paused,
        maxGasLimit,
        maxFeePerGasCap,
        maxCallsPerPeriod,
        defaultBudgetWei,
        currentPeriod,
        voucherRequired,
        voucherSigner,
        allowlistRaw,
        latestBlock,
      ] = await Promise.all([
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'owner',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'paused',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'maxGasLimit',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'maxFeePerGasCap',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'maxCallsPerPeriod',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'defaultBudgetWei',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'currentPeriod',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'voucherRequired',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'voucherSigner',
        }),
        publicClient.readContract({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'getAllowlist',
        }),
        publicClient.getBlockNumber(),
      ]);

      const fromBlock = latestBlock > 5000n ? latestBlock - 5000n : 0n;
      const [approvedLogs, rejectedLogs] = await Promise.all([
        publicClient.getContractEvents({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          eventName: 'SponsorshipApproved',
          fromBlock,
          toBlock: latestBlock,
        }),
        publicClient.getContractEvents({
          address,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          eventName: 'SponsorshipRejected',
          fromBlock,
          toBlock: latestBlock,
        }),
      ]);

      const mappedEvents: PolicyEventRecord[] = [
        ...approvedLogs.map((log, idx) => ({
          id: `${log.transactionHash}-${idx}-a`,
          type: 'approved' as const,
          sender: (log.args.sender ?? '0x0000000000000000000000000000000000000000') as Address,
          target: (log.args.target ?? '0x0000000000000000000000000000000000000000') as Address,
          selector: (log.args.selector ?? '0x00000000') as Hex,
          gasLimit: (log.args.gasLimit ?? 0n).toString(),
          detail: `Approved · reserved ${formatEther(log.args.reservedWei ?? 0n)} PHRS`,
          timestamp: Math.floor(Date.now() / 1000),
          txHash: log.transactionHash,
          source: 'on-chain' as const,
        })),
        ...rejectedLogs.map((log, idx) => ({
          id: `${log.transactionHash}-${idx}-r`,
          type: 'rejected' as const,
          sender: (log.args.sender ?? '0x0000000000000000000000000000000000000000') as Address,
          target: (log.args.target ?? '0x0000000000000000000000000000000000000000') as Address,
          selector: (log.args.selector ?? '0x00000000') as Hex,
          gasLimit: (log.args.gasLimit ?? 0n).toString(),
          reasonCode: Number(log.args.reasonCode ?? 0),
          detail: `Code ${String(log.args.reasonCode ?? 0)} · ${REASON_CODE_LABELS[Number(log.args.reasonCode ?? 0)] ?? 'Rejected'}`,
          timestamp: Math.floor(Date.now() / 1000),
          txHash: log.transactionHash,
          source: 'on-chain' as const,
        })),
      ].reverse();

      const allowlist: TargetAllowlistEntry[] = allowlistRaw.map((entry) => ({
        target: entry.target,
        allowed: entry.allowed,
        selectors: [...entry.selectors],
      }));

      setOnChainState({
        address,
        owner,
        paused,
        maxGasLimit,
        maxFeePerGasCap,
        maxCallsPerPeriod: Number(maxCallsPerPeriod),
        defaultBudgetWei,
        currentPeriod,
        voucherRequired,
        voucherSigner,
        allowlist,
        events: mappedEvents,
      });
      setMode('onchain');
      setFeedback({
        kind: 'info',
        text: `Loaded policy contract ${shortAddr(address)} from Pharos Atlantic Testnet.`,
      });
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? `Failed to read contract on Atlantic Testnet: ${err.message}`
            : 'Failed to read contract on Atlantic Testnet.',
      });
    } finally {
      setLoadingChain(false);
    }
  }, []);

  const handleLoadContractSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = contractInput.trim();
    if (!isAddress(trimmed)) {
      setFeedback({
        kind: 'error',
        text: 'Enter a valid deployed PharosSponsorPolicy address (0x...).',
      });
      return;
    }
    await loadOnChainPolicy(trimmed as Address);
  };

  // Helper for executing on-chain write transactions
  const ensureOnChainWriter = async (): Promise<{
    client: WalletClient;
    account: Address;
    contractAddress: Address;
  }> => {
    if (!onChainState) {
      throw new Error('Load a deployed PharosSponsorPolicy contract address first.');
    }
    if (!walletClient || !walletAddress) {
      throw new Error('Connect your wallet before submitting on-chain transactions.');
    }
    if (walletChainId !== pharosAtlanticTestnet.id) {
      throw new Error('Switch your wallet network to Pharos Atlantic Testnet (688689).');
    }
    return {
      client: walletClient,
      account: walletAddress,
      contractAddress: onChainState.address,
    };
  };

  // Unified state accessors
  const activePolicy =
    mode === 'onchain' && onChainState
      ? {
          address: onChainState.address,
          owner: onChainState.owner,
          paused: onChainState.paused,
          maxGasLimit: onChainState.maxGasLimit,
          maxFeePerGasCap: onChainState.maxFeePerGasCap,
          maxCallsPerPeriod: onChainState.maxCallsPerPeriod,
          defaultBudgetWei: onChainState.defaultBudgetWei,
          currentPeriod: onChainState.currentPeriod,
          voucherRequired: onChainState.voucherRequired,
          voucherSigner: onChainState.voucherSigner,
          allowlist: onChainState.allowlist,
          events: onChainState.events,
        }
      : {
          address: SANDBOX_POLICY_ADDRESS,
          owner: sandbox.owner,
          paused: sandbox.paused,
          maxGasLimit: sandbox.maxGasLimit,
          maxFeePerGasCap: sandbox.maxFeePerGasCap,
          maxCallsPerPeriod: sandbox.maxCallsPerPeriod,
          defaultBudgetWei: sandbox.defaultBudgetWei,
          currentPeriod: sandbox.currentPeriod,
          voucherRequired: sandbox.voucherRequired,
          voucherSigner: sandbox.voucherSigner,
          allowlist: sandbox.allowlist,
          events: sandbox.events,
        };

  // Policy Mutations
  const handleAddTargetWithSelector = async (
    target: Address,
    selector: Hex | null,
    label?: string,
    selectorSig?: string
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = selector
          ? await client.writeContract({
              account,
              chain: pharosAtlanticTestnet,
              address: contractAddress,
              abi: PHAROS_SPONSOR_POLICY_ABI,
              functionName: 'allowTargetWithSelectors',
              args: [target, [selector]],
            })
          : await client.writeContract({
              account,
              chain: pharosAtlanticTestnet,
              address: contractAddress,
              abi: PHAROS_SPONSOR_POLICY_ABI,
              functionName: 'setAllowedTarget',
              args: [target, true],
            });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => {
          const existing = prev.allowlist.find(
            (e) => e.target.toLowerCase() === target.toLowerCase()
          );
          let nextAllowlist: TargetAllowlistEntry[];
          if (existing) {
            nextAllowlist = prev.allowlist.map((e) => {
              if (e.target.toLowerCase() !== target.toLowerCase()) return e;
              const nextSels =
                selector && !e.selectors.some((s) => s.toLowerCase() === selector.toLowerCase())
                  ? [...e.selectors, selector]
                  : e.selectors;
              return {...e, allowed: true, selectors: nextSels};
            });
          } else {
            nextAllowlist = [
              ...prev.allowlist,
              {target, allowed: true, selectors: selector ? [selector] : []},
            ];
          }
          return {
            ...prev,
            allowlist: nextAllowlist,
            targetLabels: label
              ? {...prev.targetLabels, [target.toLowerCase()]: label}
              : prev.targetLabels,
            selectorLabels:
              selector && selectorSig
                ? {...prev.selectorLabels, [selector.toLowerCase()]: selectorSig}
                : prev.selectorLabels,
          };
        });
        setFeedback({
          kind: 'info',
          text: `Allowlisted ${shortAddr(target)}${selector ? ` with selector ${selector}` : ''}.`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Transaction failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleTarget = async (target: Address, allowed: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'setAllowedTarget',
          args: [target, allowed],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => ({
          ...prev,
          allowlist: prev.allowlist.map((e) =>
            e.target.toLowerCase() === target.toLowerCase() ? {...e, allowed} : e
          ),
        }));
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update target status.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleAddSelector = async (target: Address, selector: Hex, sigLabel?: string) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'setAllowedSelector',
          args: [target, selector, true],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => ({
          ...prev,
          allowlist: prev.allowlist.map((e) => {
            if (e.target.toLowerCase() !== target.toLowerCase()) return e;
            if (e.selectors.some((s) => s.toLowerCase() === selector.toLowerCase())) return e;
            return {...e, selectors: [...e.selectors, selector]};
          }),
          selectorLabels: sigLabel
            ? {...prev.selectorLabels, [selector.toLowerCase()]: sigLabel}
            : prev.selectorLabels,
        }));
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to add selector.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveSelector = async (target: Address, selector: Hex) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'setAllowedSelector',
          args: [target, selector, false],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => ({
          ...prev,
          allowlist: prev.allowlist.map((e) =>
            e.target.toLowerCase() === target.toLowerCase()
              ? {
                  ...e,
                  selectors: e.selectors.filter(
                    (s) => s.toLowerCase() !== selector.toLowerCase()
                  ),
                }
              : e
          ),
        }));
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to remove selector.',
      });
    } finally {
      setBusy(false);
    }
  };

  // Runs one owner transaction on-chain, or the matching sandbox update.
  const mutatePolicy = async (
    functionName: 'setLimits' | 'setBudget' | 'newPeriod',
    args: readonly unknown[],
    sandboxUpdate: (prev: SandboxPolicyState) => SandboxPolicyState,
    done: string
  ) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName,
          args,
        } as Parameters<typeof client.writeContract>[0]);
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox(sandboxUpdate);
        setFeedback({kind: 'info', text: done});
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update the policy.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLimits = (limits: PolicyLimits) =>
    mutatePolicy(
      'setLimits',
      [limits.maxGasLimit, limits.maxFeePerGasCap, BigInt(limits.maxCallsPerPeriod), limits.defaultBudgetWei],
      (prev) => ({...prev, ...limits}),
      'Limits updated.'
    );

  const handleSetBudget = (account: Address, amountWei: bigint) =>
    mutatePolicy(
      'setBudget',
      [account, amountWei],
      (prev) => ({...prev, budgets: {...prev.budgets, [account.toLowerCase()]: amountWei}}),
      `Budget set for ${shortAddr(account)}.`
    );

  const handleNewPeriod = () =>
    mutatePolicy(
      'newPeriod',
      [],
      (prev) => ({...prev, currentPeriod: prev.currentPeriod + 1n, usage: {}}),
      'New period started. Call counts and spend are reset.'
    );

  const handleSaveVoucherConfig = async (required: boolean, signer: Address) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'setVoucherConfig',
          args: [required, signer],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => ({
          ...prev,
          voucherRequired: required,
          voucherSigner: signer,
        }));
        setFeedback({
          kind: 'info',
          text: `Voucher gate ${required ? 'required' : 'optional'} · Signer ${shortAddr(signer)}.`,
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to update voucher settings.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTogglePaused = async (nextPaused: boolean) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'setPaused',
          args: [nextPaused],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
      } else {
        setSandbox((prev) => ({...prev, paused: nextPaused}));
        setFeedback({
          kind: 'info',
          text: nextPaused ? 'Policy paused.' : 'Policy resumed.',
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Failed to toggle pause state.',
      });
    } finally {
      setBusy(false);
    }
  };

  // Simulation & Execution
  const handleGenerateVoucher = async (ctx: PaymentContextInput): Promise<Hex> => {
    const validThrough = activePolicy.currentPeriod;
    if (mode === 'onchain' && onChainState) {
      if (!walletClient || !walletAddress) {
        throw new Error('Connect the voucher signer wallet to sign an on-chain voucher.');
      }
      const digest = await publicClient.readContract({
        address: onChainState.address,
        abi: PHAROS_SPONSOR_POLICY_ABI,
        functionName: 'voucherDigest',
        args: [toPaymentContext(ctx), validThrough],
      });
      const sig = await walletClient.signMessage({account: walletAddress, message: {raw: digest}});
      return encodePayerDataVoucher(validThrough, sig);
    }

    // Sandbox: use the connected wallet if it is the signer, else the public test key.
    if (
      walletClient &&
      walletAddress &&
      sandbox.voucherSigner.toLowerCase() === walletAddress.toLowerCase()
    ) {
      const digest = computeVoucherDigest(SANDBOX_POLICY_ADDRESS, ctx, validThrough);
      const sig = await walletClient.signMessage({account: walletAddress, message: {raw: digest}});
      return encodePayerDataVoucher(validThrough, sig);
    }

    return signSandboxVoucher(ctx, validThrough);
  };

  const previewOnChain = async (address: Address, ctx: PaymentContextInput) => {
    const [approved, code] = await publicClient.readContract({
      address,
      abi: PHAROS_SPONSOR_POLICY_ABI,
      functionName: 'previewWillPay',
      args: [toPaymentContext(ctx)],
    });
    return {approved, reasonCode: Number(code), reason: REASON_CODE_LABELS[Number(code)] ?? 'Unknown'};
  };

  const handleDryRun = async (ctx: PaymentContextInput) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain' && onChainState) {
        const preview = await previewOnChain(onChainState.address, ctx);
        setLastSimResult({
          ...preview,
          checks: [
            {
              rule: 'On-chain previewWillPay()',
              passed: preview.approved,
              detail: `Code ${preview.reasonCode} (${preview.reason})`,
            },
          ],
        });
      } else {
        setLastSimResult(await evaluateSandboxPolicy(sandbox, ctx));
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Dry-run evaluation failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitWillPay = async (ctx: PaymentContextInput) => {
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === 'onchain') {
        const {client, account, contractAddress} = await ensureOnChainWriter();
        if (account.toLowerCase() !== ctx.sender.toLowerCase()) {
          throw new Error('A direct willPay() call is only accepted when sender is your connected wallet.');
        }
        const preview = await previewOnChain(contractAddress, ctx);
        const hash = await client.writeContract({
          account,
          chain: pharosAtlanticTestnet,
          address: contractAddress,
          abi: PHAROS_SPONSOR_POLICY_ABI,
          functionName: 'willPay',
          args: [toPaymentContext(ctx)],
        });
        await publicClient.waitForTransactionReceipt({hash});
        await loadOnChainPolicy(contractAddress);
        setLastSimResult({
          ...preview,
          checks: [
            {
              rule: 'On-chain willPay() transaction',
              passed: preview.approved,
              detail: `Confirmed in tx ${shortAddr(hash)} · ${preview.reason}`,
            },
          ],
        });
      } else {
        const sim = await evaluateSandboxPolicy(sandbox, ctx);
        setLastSimResult(sim);
        const key = ctx.sender.toLowerCase();
        const reserve = ctx.gasLimit * ctx.maxFeePerGas;

        setSandbox((prev) => {
          const used = prev.usage[key] ?? {calls: 0, spentWei: 0n};
          const newEvent: PolicyEventRecord = {
            id: `sim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            type: sim.approved ? 'approved' : 'rejected',
            sender: ctx.sender,
            target: ctx.target,
            selector: ctx.selector,
            gasLimit: ctx.gasLimit.toString(),
            reasonCode: sim.reasonCode,
            detail: sim.approved
              ? `Approved · reserved ${formatEther(reserve)} PHRS`
              : `Code ${sim.reasonCode} · ${sim.reason}`,
            timestamp: Math.floor(Date.now() / 1000),
            source: 'simulator',
          };

          return {
            ...prev,
            usage: sim.approved
              ? {...prev.usage, [key]: {calls: used.calls + 1, spentWei: used.spentWei + reserve}}
              : prev.usage,
            usedVouchers: sim.voucherHash
              ? {...prev.usedVouchers, [`${key}:${sim.voucherHash}`]: true}
              : prev.usedVouchers,
            events: [newEvent, ...prev.events].slice(0, 50),
          };
        });
      }
    } catch (err: unknown) {
      setFeedback({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Execution failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const activeTargetCount = activePolicy.allowlist.filter((e) => e.allowed).length;
  const activeSelectorCount = activePolicy.allowlist
    .filter((e) => e.allowed)
    .reduce((acc, e) => acc + e.selectors.length, 0);

  const lastOutcome: 'approved' | 'rejected' | null =
    lastSimResult !== null
      ? lastSimResult.approved
        ? 'approved'
        : 'rejected'
      : activePolicy.events[0]?.type ?? null;

  return (
    <div
      data-surface="dark"
      className="relative min-h-screen text-[var(--ui-text)]"
    >
      <PharosThreeBackground
        paused={activePolicy.paused}
        lastOutcome={lastOutcome}
      />

      <div className="relative z-10 flex min-h-screen flex-col">
        <TopBar
          activeTab={activeTab}
          onTabChange={(tab) => {
            setInspect3D(false);
            setActiveTab(tab);
          }}
          walletAddress={walletAddress}
          walletChainId={walletChainId}
          connecting={connecting}
          onConnectWallet={handleConnectWallet}
          onSwitchNetwork={handleSwitchNetwork}
        />

        <main className="mx-auto w-full max-w-[1280px] flex-1 space-y-6 px-4 py-6 sm:px-6">
          {/* Workspace Context, 3D Background Selector & Contract Target Bar */}
          <section className="panel-3d rounded-xl px-6 py-4">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ui-text-muted)]">
                  <span>Pharos Atlantic Testnet</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">Chain ID 688689</span>
                  <span aria-hidden="true">·</span>
                  <span>Type-0x53 Policy</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-medium ${
                      activePolicy.paused ? 'text-[#EF4444]' : 'text-[#22C55E]'
                    }`}
                  >
                    {activePolicy.paused ? 'Paused' : 'Active'}
                  </span>
                </div>
                <h1 className="mt-1 text-xl font-semibold tracking-tight text-[var(--ui-text)] [text-wrap:balance]">
                  Gas Sponsorship Policy Console
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] p-1">
                  <button
                    type="button"
                    onClick={() => setMode('sandbox')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      mode === 'sandbox'
                        ? 'bg-[#416EFC] text-white shadow-xs'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    Sandbox Simulator
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (onChainState) {
                        setMode('onchain');
                      } else {
                        setFeedback({
                          kind: 'info',
                          text: 'Paste your deployed PharosSponsorPolicy address on Atlantic Testnet and click Load.',
                        });
                      }
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      mode === 'onchain'
                        ? 'bg-[#416EFC] text-white shadow-xs'
                        : 'text-[var(--ui-text-muted)] hover:text-[var(--ui-text)]'
                    }`}
                  >
                    Atlantic On-Chain
                  </button>
                </div>

                <form onSubmit={handleLoadContractSubmit} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={contractInput}
                    onChange={(e) => setContractInput(e.target.value)}
                    placeholder="Deployed policy address (0x...)"
                    className="w-52 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-1.5 font-mono text-xs text-[var(--ui-text)] placeholder:text-[var(--ui-text-muted)] focus:border-[#416EFC] focus:outline-none sm:w-60"
                  />
                  <button
                    type="submit"
                    disabled={loadingChain}
                    className="rounded-lg border border-[var(--ui-border)] bg-[#030819] px-3.5 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(110,226,254,0.2)] transition-colors hover:bg-[#111B3D] disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {loadingChain ? 'Loading...' : 'Load'}
                  </button>
                </form>

                {mode === 'sandbox' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSandbox(createInitialSandboxState());
                      setLastSimResult(null);
                      setFeedback({kind: 'info', text: 'Sandbox state reset to defaults.'});
                    }}
                    title="Reset sandbox state"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-2.5 py-1.5 text-xs text-[var(--ui-text-muted)] hover:border-[#416EFC] hover:text-[var(--ui-text)] cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setInspect3D((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {inspect3D ? (
                    <>
                      <Eye className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" aria-hidden="true" />
                      Show Panels
                    </>
                  ) : (
                    <>
                      <EyeOff className="h-3.5 w-3.5 text-[var(--ui-accent-text)]" aria-hidden="true" />
                      Inspect 3D
                    </>
                  )}
                </button>
              </div>
            </div>

            {showWalletPicker && discoveredWallets.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-4 py-3">
                <span className="text-xs font-medium text-[var(--ui-text)]">
                  Select a detected wallet extension (EIP-6963):
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  {discoveredWallets.map((w) => (
                    <button
                      key={w.info.uuid}
                      type="button"
                      disabled={connecting}
                      onClick={() => connectSelectedProvider(w.provider, w.info.name)}
                      className="inline-flex items-center gap-2 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-input-bg)] px-3 py-1.5 text-xs font-medium text-[var(--ui-text)] transition-colors hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] disabled:opacity-60 cursor-pointer"
                    >
                      {w.info.icon && (
                        <img
                          src={w.info.icon}
                          alt=""
                          referrerPolicy="no-referrer"
                          className="h-4 w-4 rounded-xs object-contain"
                        />
                      )}
                      {w.info.name}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setShowWalletPicker(false)}
                    className="px-2 py-1 text-xs text-[var(--ui-text-muted)] hover:text-[var(--ui-text)] cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {feedback && (
              <div
                className={`mt-4 rounded-lg border px-4 py-2.5 text-xs ${
                  feedback.kind === 'error'
                    ? 'border-[#EF4444]/40 bg-[#DC2626]/15 text-[#FCA5A5]'
                    : 'border-[#416EFC]/40 bg-[#416EFC]/15 text-[var(--ui-text)]'
                }`}
              >
                {feedback.text}
              </div>
            )}
          </section>

          {!inspect3D && (
            <>
              {/* 4-Column 3D Policy Summary Strip */}
              <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="card-3d-lift rounded-xl px-5 py-4">
                  <p className="text-xs text-[var(--ui-text-muted)]">Allowlist Scope</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-[var(--ui-text)] tabular-nums">
                    {activeTargetCount} targets · {activeSelectorCount} fns
                  </p>
                  <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                    Active contracts & 4-byte selectors
                  </p>
                </div>

                <div className="card-3d-lift rounded-xl px-5 py-4">
                  <p className="text-xs text-[var(--ui-text-muted)]">Per-Call Gas Cap</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-[var(--ui-text)] tabular-nums">
                    {formatGas(activePolicy.maxGasLimit)}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                    Max gas units per type-0x53 call
                  </p>
                </div>

                <div className="card-3d-lift rounded-xl px-5 py-4">
                  <p className="text-xs text-[var(--ui-text-muted)]">Sender Quota</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-[var(--ui-text)] tabular-nums">
                    {activePolicy.maxCallsPerPeriod === 0
                      ? 'No call limit'
                      : `${activePolicy.maxCallsPerPeriod} calls`}
                  </p>
                  <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                    Plus a PHRS budget · period {activePolicy.currentPeriod.toString()}
                  </p>
                </div>

                <div className="card-3d-lift rounded-xl px-5 py-4">
                  <p className="text-xs text-[var(--ui-text-muted)]">Voucher Gate (payerData)</p>
                  <p className="mt-1 font-mono text-xl font-semibold text-[var(--ui-text)]">
                    {activePolicy.voucherRequired ? 'Required' : 'Optional'}
                  </p>
                  <p className="mt-1 font-mono text-xs text-[var(--ui-text-muted)] truncate">
                    Signer {shortAddr(activePolicy.voucherSigner)}
                  </p>
                </div>
              </section>

              {/* Active View Content */}
              {activeTab === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="card-3d-lift flex items-center justify-between rounded-xl px-6 py-4">
                      <div>
                        <h2 className="text-sm font-semibold text-[var(--ui-text)]">
                          Configure Allowlist & Quota Caps
                        </h2>
                        <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
                          Manage approved contracts, selectors, gas and fee caps, and sender budgets.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('rules')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-surface-muted)] px-3.5 py-2 text-xs font-medium text-[var(--ui-text)] hover:border-[#416EFC] hover:text-[var(--ui-accent-text)] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Edit Rules
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="card-3d-lift flex items-center justify-between rounded-xl px-6 py-4">
                      <div>
                        <h2 className="text-sm font-semibold text-[var(--ui-text)]">
                          Test Type-0x53 Sponsorship Calls
                        </h2>
                        <p className="mt-0.5 text-xs text-[var(--ui-text-muted)]">
                          Dry-run boundary cases or submit live <span className="font-mono">willPay()</span> transactions.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('simulator')}
                        className="btn-3d-primary inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Open Simulator
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <EventsLedger
                    events={activePolicy.events}
                    mode={mode}
                    loading={loadingChain}
                    onRefresh={() =>
                      onChainState ? loadOnChainPolicy(onChainState.address) : Promise.resolve()
                    }
                  />
                </div>
              )}

              {activeTab === 'rules' && (
                <div className="space-y-6">
                  <AllowlistPanel
                    allowlist={activePolicy.allowlist}
                    targetLabels={sandbox.targetLabels}
                    selectorLabels={sandbox.selectorLabels}
                    busy={busy}
                    onAddTargetWithSelector={handleAddTargetWithSelector}
                    onToggleTarget={handleToggleTarget}
                    onAddSelector={handleAddSelector}
                    onRemoveSelector={handleRemoveSelector}
                  />

                  <LimitsPanel
                    maxGasLimit={activePolicy.maxGasLimit}
                    maxFeePerGasCap={activePolicy.maxFeePerGasCap}
                    maxCallsPerPeriod={activePolicy.maxCallsPerPeriod}
                    defaultBudgetWei={activePolicy.defaultBudgetWei}
                    currentPeriod={activePolicy.currentPeriod}
                    voucherRequired={activePolicy.voucherRequired}
                    voucherSigner={activePolicy.voucherSigner}
                    paused={activePolicy.paused}
                    connectedWallet={walletAddress}
                    busy={busy}
                    onSaveLimits={handleSaveLimits}
                    onSetBudget={handleSetBudget}
                    onNewPeriod={handleNewPeriod}
                    onSaveVoucherConfig={handleSaveVoucherConfig}
                    onTogglePaused={handleTogglePaused}
                  />
                </div>
              )}

              {activeTab === 'simulator' && (
                <div className="space-y-6">
                  <TransactionSimulator
                    mode={mode}
                    policyAddress={activePolicy.address}
                    allowlist={activePolicy.allowlist}
                    maxGasLimit={activePolicy.maxGasLimit}
                    connectedWallet={walletAddress}
                    busy={busy}
                    lastResult={lastSimResult}
                    onDryRun={handleDryRun}
                    onSubmitWillPay={handleSubmitWillPay}
                    onGenerateVoucher={handleGenerateVoucher}
                  />

                  <EventsLedger
                    events={activePolicy.events}
                    mode={mode}
                    loading={loadingChain}
                    onRefresh={() =>
                      onChainState ? loadOnChainPolicy(onChainState.address) : Promise.resolve()
                    }
                  />
                </div>
              )}

              {activeTab === 'contract' && <ContractSourcePanel />}
            </>
          )}
        </main>

        <footer className="mx-auto flex w-full max-w-[1280px] flex-wrap items-center justify-between gap-4 border-t border-[var(--ui-border)] px-4 py-5 text-xs text-[var(--ui-text-muted)] sm:px-6">
          <span>Pharos Sponsor Policy · Atlantic Testnet (Chain ID 688689)</span>
          <div className="flex items-center gap-4">
            <a
              href="https://atlantic.pharosscan.xyz"
              target="_blank"
              rel="noreferrer"
              className="hover:text-[var(--ui-text)] hover:underline"
            >
              Atlantic Explorer
            </a>
            <span className="font-mono">RPC https://atlantic.dplabs-internal.com</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
