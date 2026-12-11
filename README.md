# Pharos Sponsor Policy (`willPay`) & Operator Console

A reusable, zero-dependency Solidity gas sponsorship policy contract (`PharosSponsorPolicy.sol`) and operator console built for **Pharos Atlantic Testnet (Chain ID `688689`)** type-`0x53` sponsored transactions.

The contract exposes `willPay(PaymentContext calldata ctx)` so a Pharos fee-payer/sponsor executor—or any developer testing locally—can deterministically decide whether to sponsor gas for a transaction without exposing the sponsor's `PHRS` reserve to unbounded gas drains or spam.

---

## Network Reference (Pharos Atlantic Testnet)

| Parameter | Value |
| --- | --- |
| **Network Name** | Pharos Atlantic Testnet |
| **Chain ID** | `688689` (`0xa8231`) |
| **Currency Symbol** | `PHRS` |
| **RPC URL** | `https://atlantic.dplabs-internal.com` |
| **WebSocket URL** | `wss://atlantic.dplabs-internal.com` |
| **Block Explorer** | `https://atlantic.pharosscan.xyz` |

---

## Repository Structure

```text
├── contracts/
│   ├── PharosSponsorPolicy.sol          # Reusable policy contract (Solidity ^0.8.24, zero external imports)
│   └── test/
│       └── PharosSponsorPolicy.t.sol    # Foundry boundary-case test suite
├── src/
│   ├── contracts/
│   │   └── pharosSponsorPolicy.ts       # Pharos Atlantic chain config, TS types, and viem ABI
│   ├── lib/
│   │   ├── wallet.ts                    # Browser EIP-1193 wallet & Atlantic network switcher
│   │   └── sandboxPolicy.ts             # EVM-faithful TypeScript policy & ECDSA voucher engine
│   ├── components/
│   │   ├── TopBar.tsx                   # Navigation & Atlantic wallet connection bar
│   │   ├── AllowlistPanel.tsx           # Target contract & 4-byte selector management
│   │   ├── LimitsPanel.tsx              # Gas cap, rate limit, voucher gate, and pause controls
│   │   ├── TransactionSimulator.tsx     # 8-field PaymentContext dry-run & willPay() executor
│   │   ├── EventsLedger.tsx             # SponsorshipApproved / SponsorshipRejected log viewer
│   │   └── ContractSourcePanel.tsx      # Embedded Solidity source, ABI, and deploy command
│   └── App.tsx
└── README.md
```

---

## Smart Contract Architecture (`PharosSponsorPolicy.sol`)

### 1. The 8-Field `PaymentContext` Struct

`willPay(PaymentContext calldata ctx)` accepts an 8-field `PaymentContext` struct representing a type-`0x53` sponsored transaction:

```solidity
struct PaymentContext {
    address sender;       // 1. Account initiating the sponsored call
    address target;       // 2. Destination contract address
    bytes4 selector;      // 3. 4-byte function selector (bytes4(calldata[:4]))
    uint256 gasLimit;     // 4. Gas limit requested by the transaction
    uint256 maxFeePerGas; // 5. Maximum fee per gas (wei) declared on the type-0x53 tx
    uint256 value;        // 6. Native PHRS value (wei) sent with the call
    uint256 nonce;        // 7. Sender nonce for replay protection
    bytes payerData;      // 8. Sponsor payload: ABI-encoded (uint256 validUntil, bytes signature)
}
```

> **Adjusting field layout:** The struct definition and `voucherDigest(...)` are isolated at the top of `contracts/PharosSponsorPolicy.sol`. If your Pharos protocol runtime orders or types any of the 8 fields differently (for example, `bytes calldata data` instead of `bytes4 selector`), update `PaymentContext` and extract `bytes4(ctx.data[:4])` inside `_evaluatePolicy`.

### 2. Core Functions

- **`willPay(PaymentContext calldata ctx) external returns (bool)`**
  Evaluates all policy rules in order.
  - On **rejection**, it emits `SponsorshipRejected(sender, target, selector, gasLimit, reasonCode, reason)` and returns `false` (instead of reverting, so callers receive structured rejection reasons on-chain).
  - On **approval**, it marks any redeemed voucher digest as spent, increments the sender's rate-limit window counter, emits `SponsorshipApproved(sender, target, selector, gasLimit, windowCount)`, and returns `true`.
- **`previewWillPay(PaymentContext calldata ctx) external view returns (bool approved, uint8 reasonCode, string memory reason)`**
  Read-only dry-run helper used by UIs and off-chain relayers via `eth_call` before submitting transactions.

### 3. Policy Rules

1. **Target Contract & Function Selector Allowlist**
   - Both `allowedTargets[ctx.target]` and `allowedSelectors[ctx.target][ctx.selector]` must be `true`.
   - Manage with `allowTargetWithSelectors(target, selectors[])`, `setAllowedTarget(target, allowed)`, and `setAllowedSelector(target, selector, allowed)`.
   - `getAllowlist()` returns the full active list of tracked contracts and selectors for frontend dashboards without requiring a separate subgraph.
2. **Per-Call Gas Limit Cap (`maxGasLimit`)**
   - Rejects transactions where `ctx.gasLimit == 0` or `ctx.gasLimit > maxGasLimit` (Reason Code `4`).
3. **Per-Address Fixed-Window Rate Limit**
   - Configured via `setRateLimit(maxCalls, windowSeconds)`.
   - Each `ctx.sender` gets up to `rateLimitMaxCalls` sponsored calls inside a tumbling `rateLimitWindowSeconds` window.
   - Setting `rateLimitMaxCalls = 0` disables rate limiting cleanly.
4. **Optional ECDSA Voucher Check (`ctx.payerData`)**
   - Controlled by `setVoucherConfig(bool required, address signer)`.
   - When `voucherRequired == true` (or when `ctx.payerData.length > 0` and `voucherSigner != address(0)`), `ctx.payerData` must ABI-encode `(uint256 validUntil, bytes signature)`:
     - `block.timestamp <= validUntil` (rejects expired vouchers with Code `7`)
     - `digest = keccak256(abi.encode(block.chainid, address(this), sender, target, selector, gasLimit, nonce, validUntil))`
     - `usedVouchers[digest]` must be `false` (prevents replay with Code `9`)
     - `ecrecover` over the EIP-191 Ethereum Signed Message hash must equal `voucherSigner` (rejects invalid signers with Code `8`, enforces EIP-2 `s`-malleability check).
5. **Optional `sponsorExecutor` Guard**
   - Defaults to `address(0)` (open for testnet demos and direct testing).
   - In production, call `setSponsorExecutor(pharosFeePayerAddress)` so third parties cannot call `willPay` directly to burn another user's rate-limit quota.

### 4. Rejection Reason Codes

| Code | Constant | Meaning |
| --- | --- | --- |
| `1` | `REASON_PAUSED` | Sponsorship policy is paused by owner |
| `2` | `REASON_TARGET_NOT_ALLOWED` | Target contract is not allowlisted |
| `3` | `REASON_SELECTOR_NOT_ALLOWED` | 4-byte function selector is not allowlisted for target |
| `4` | `REASON_GAS_LIMIT_EXCEEDED` | `gasLimit` is `0` or exceeds `maxGasLimit` |
| `5` | `REASON_RATE_LIMIT_EXCEEDED` | Sender reached `rateLimitMaxCalls` in current window |
| `6` | `REASON_VOUCHER_MISSING_OR_MALFORMED` | `payerData` missing or invalid ABI `(uint256, bytes)` |
| `7` | `REASON_VOUCHER_EXPIRED` | `block.timestamp > validUntil` |
| `8` | `REASON_VOUCHER_INVALID_SIGNER` | Recovered signer does not match `voucherSigner` |
| `9` | `REASON_VOUCHER_ALREADY_USED` | Voucher digest already redeemed |
| `10` | `REASON_UNAUTHORIZED_EXECUTOR` | `msg.sender != sponsorExecutor` when guard is enabled |

---

## Deploying `PharosSponsorPolicy.sol` to Pharos Atlantic Testnet

Because `PharosSponsorPolicy.sol` has **zero external package dependencies**, you can deploy it using Foundry, Hardhat, or Remix IDE.

### Option A: Deploy with Foundry (`forge`)

1. Install Foundry if not already installed:
   ```bash
   curl -L https://foundry.paradigm.xyz | bash
   foundryup
   ```

2. Export your environment variables:
   ```bash
   export PHAROS_RPC="https://atlantic.dplabs-internal.com"
   export DEPLOYER_PK="0xYOUR_PRIVATE_KEY"
   export OWNER_ADDR="0xYOUR_ADMIN_ADDRESS"
   export VOUCHER_SIGNER="0xYOUR_SIGNER_OR_ZERO_ADDRESS"
   ```

3. Run the boundary test suite first:
   ```bash
   forge test --contracts contracts -vvv
   ```

4. Deploy `PharosSponsorPolicy` to Pharos Atlantic Testnet (Chain ID `688689`):
   ```bash
   forge create contracts/PharosSponsorPolicy.sol:PharosSponsorPolicy \
     --rpc-url "$PHAROS_RPC" \
     --private-key "$DEPLOYER_PK" \
     --constructor-args \
       "$OWNER_ADDR" \
       350000 \
       5 \
       3600 \
       false \
       "$VOUCHER_SIGNER"
   ```
   Constructor arguments in order:
   1. `initialOwner`: Admin address allowed to edit allowlists and caps
   2. `initialMaxGasLimit`: `350000` (gas units per call)
   3. `initialRateLimitMaxCalls`: `5` calls per window
   4. `initialRateLimitWindowSeconds`: `3600` seconds (1 hour)
   5. `initialVoucherRequired`: `false` (vouchers optional initially)
   6. `initialVoucherSigner`: Address of voucher signer (or `0x0000000000000000000000000000000000000000`)

5. Allowlist your dApp's contract and selectors via `cast`:
   ```bash
   export POLICY_ADDR="0xDEPLOYED_POLICY_ADDRESS"
   cast send "$POLICY_ADDR" \
     "allowTargetWithSelectors(address,bytes4[])" \
     0xTARGET_CONTRACT "[0xa9059cbb,0x40c10f19]" \
     --rpc-url "$PHAROS_RPC" \
     --private-key "$DEPLOYER_PK"
   ```

### Option B: Deploy with Remix IDE

1. Open [Remix IDE](https://remix.ethereum.org) and paste `contracts/PharosSponsorPolicy.sol`.
2. Compile with Solidity `0.8.24` (or `0.8.26`, optimizer enabled, `200` runs).
3. Connect MetaMask to **Pharos Atlantic Testnet**:
   - **Network Name:** Pharos Atlantic Testnet
   - **RPC URL:** `https://atlantic.dplabs-internal.com`
   - **Chain ID:** `688689`
   - **Currency Symbol:** `PHRS`
   - **Block Explorer:** `https://atlantic.pharosscan.xyz`
4. Select **Injected Provider - MetaMask** in Remix, fill the 6 constructor arguments, and click **Deploy**.

---

## Testing Boundary Cases

The included Foundry suite (`contracts/test/PharosSponsorPolicy.t.sol`) and the UI's **Tx Simulator** verify these critical boundary conditions:

1. **Allowed vs Disallowed Target & Selector**
   - Allowed target + allowed selector → `willPay` returns `true`, emits `SponsorshipApproved`.
   - Unlisted target → returns `false`, emits `SponsorshipRejected(..., code = 2)`.
   - Allowed target + unlisted selector (even differing by 1 bit) → returns `false`, emits `SponsorshipRejected(..., code = 3)`.
2. **Exact Gas Limit Cap Boundary**
   - With `maxGasLimit = 300_000`:
     - `gasLimit = 300_000` → **Approved** (`<= maxGasLimit`).
     - `gasLimit = 300_001` → **Rejected** (Code `4`).
     - `gasLimit = 0` → **Rejected** (Code `4`).
3. **Rate Limit Quota & Window Reset**
   - With `rateLimitMaxCalls = 3`, `rateLimitWindowSeconds = 3600`:
     - Calls 1, 2, 3 from `userA` → **Approved** (`windowCount` = 1, 2, 3).
     - Call 4 from `userA` in the same window → **Rejected** (Code `5`).
     - Call from `userB` in the same window → **Approved** (independent per-sender counter).
     - After `block.timestamp` advances by `3600` seconds → `userA` resets to `windowCount = 1` and passes.
4. **Voucher Signature, Expiry & Replay Protection**
   - With `voucherRequired = true`:
     - Empty `payerData` → **Rejected** (Code `6`).
     - Voucher signed for `nonce = 1`, submitted with `nonce = 2` or mutated `gasLimit` → **Rejected** (Code `8`).
     - Expired `validUntil` → **Rejected** (Code `7`).
     - Valid voucher redeemed once → **Approved**; re-submitting the exact same `PaymentContext` → **Rejected** (Code `9`).

---

## Running the Frontend Operator Console

### Prerequisites

- Node.js `>= 18`
- npm `>= 9`

### Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

### Production Build

```bash
npm run build
npm run preview
```

### Using the Console

1. **Sandbox Simulator Mode (Default)**
   Works immediately without deploying a contract or holding testnet `PHRS`. Lets you add/remove targets and selectors, tune gas caps and rate limits, sign real ECDSA vouchers via `viem`, dry-run `previewWillPay`, and execute stateful `willPay` simulations that populate the Sponsorship Decisions Log.
2. **Atlantic On-Chain Mode**
   - Click **Connect Wallet** in the top bar and click **Switch to Atlantic** if your wallet is on another network (automatically adds Chain ID `688689` via `wallet_addEthereumChain` if missing).
   - Paste your deployed `PharosSponsorPolicy` address into the **Deployed policy address** input and click **Load**.
   - The console reads live allowlists, gas cap, rate limits, voucher config, and recent `SponsorshipApproved` / `SponsorshipRejected` logs directly from `https://atlantic.dplabs-internal.com`, and signs real admin/simulator transactions with your connected wallet.
