# Pharos Sponsor Policy

A reusable `willPay` sponsor contract for native sponsored transactions (type `0x53`) on Pharos Atlantic Testnet (chain `688689`), with tests, verification scripts and a web console. Entry for Track 1 of Build Gasless on Pharos.

It implements the 8-field `ISponsor.willPay(PaymentContext)` interface, selector `0x1e0cf379`.

## What gets sponsored

All of these must hold, checked in this order:

| Code | Refused when |
| --- | --- |
| 10 | The caller is not `ctx.sender` (stops spending another user's quota) |
| 1 | The policy is paused |
| 11 | Wrong chain ID |
| 12 | Not exactly one call |
| 2 / 3 | Target or 4-byte selector not allowlisted |
| 13 | The call carries value |
| 4 / 14 | Gas limit or max fee per gas over its cap |
| 6 – 9 | Voucher (optional) malformed, expired, wrongly signed or reused |
| 5 | Sender's call quota for this period is used up |
| 15 | `gasLimit × maxFeePerGas` does not fit the sender's remaining budget |

A refusal returns `false`; it never reverts on bad input. On a native `0x53` transaction the chain drops events from a refused frame, so use `previewWillPay(ctx)` to read the reason code.

### Design choices

- **No block clock and no contract calls in `willPay`** (only the `ecrecover` precompile). Quota periods advance when the owner calls `newPeriod()`.
- **Only the sender's own storage is written,** so different senders can run in parallel.
- **Reservations are not refunded.** The budget is charged the worst case, not the gas used. A call that reverts in the target still spends quota.
- **The owner is trusted** to set rules, start periods and withdraw the vault.

## Requirements

Node.js 20.12 or later. Foundry for the contract tests.

```bash
npm install
forge test            # contract tests
npm run dev           # web console on http://localhost:3000
```

## Deploy and verify on Atlantic

1. `cp .env.example .env` and add testnet keys for the owner and accounts A, B and C. Owner, A and C need a little PHRS for gas. A and B need a budget on the organisers' ChallengeSponsor (from registration).
2. Deploy. This allowlists `ReferenceApp.run(uint256)` and budgets A and B on your policy.
   ```bash
   npm run deploy                  # dry run
   npm run deploy -- --broadcast
   ```
3. Run the boundary checks.
   ```bash
   npm run verify                  # dry run
   npm run verify -- --broadcast
   ```

| Part | What it shows | Paid by |
| --- | --- | --- |
| 1 | Your policy called directly: spoofed sender, zero budget, changed target or selector, value, gas over cap. A's and B's quotas are read before and after | The caller |
| 2 | Native `0x53` on ChallengeSponsor: Account B's control, A's reverting call still spending quota, C refused and charged | ChallengeSponsor, except the refusal |
| 3 | Native `0x53` on your policy (`npm run verify -- --broadcast --own-sponsor`) | Your vault |

The run writes `SUBMISSION_PROOF.md` (snapshot, transaction links, fee attribution) and `evidence/`. Commit both, plus `deployments/atlantic.json`. Account B's control is sent once and reused; `--fresh-control` sends another.

### Part 3: funding your own sponsor

A sponsor can only pay once its gas price cap is set and its locked balance is above the network's water level, which the organisers' starter kit puts at roughly 200 PROS at a 10 gwei cap.

```bash
npm run fund -- --broadcast        # set the cap (default 1 gwei)
npm run fund -- 25 --broadcast     # also lock 25 PHRS
```

Parts 1 and 2 do not need this.

## Layout

```text
contracts/PharosSponsorPolicy.sol      policy
contracts/interfaces/ISponsor.sol      Pharos interface
contracts/test/                        Foundry tests
scripts/                               deploy, fund, verify, 0x53 encoder
src/                                   web console (sandbox simulator and on-chain admin)
```

## Credits

`ISponsor.sol` and `scripts/sponsored_tx.js` come from [pharos-sponsored-tx-challenge-starter-kit](https://github.com/code-tsao/pharos-sponsored-tx-challenge-starter-kit) (Apache-2.0).
