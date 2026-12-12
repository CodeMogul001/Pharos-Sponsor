// Boundary verification. Dry run by default; add --broadcast to send transactions.
//
//   Part 1  Your policy, called directly: self-paid `willPay` transactions from A and C.
//   Part 2  Native 0x53 against the organisers' ChallengeSponsor: Account B control,
//           A's reverting call (quota still spent) and C's refused request.
//   Part 3  Native 0x53 paid by your policy. Only with --own-sponsor, after its vault is funded.
//
// Everything observed is written to evidence/. Account B's control is sent once and reused;
// pass --fresh-control to send another.
import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {ethers} from 'ethers';
import {encodeFunctionData, formatEther, toHex} from 'viem';
import {signSponsoredTransaction} from './sponsored_tx.js';
import {
  ADDRESSES, EXPLORER, ROOT, RPC_URL, account, chain, challengeAbi, compilePolicy,
  policyAddress, publicClient, referenceAbi, walletFor,
} from './common.mjs';

const flags = new Set(process.argv.slice(2));
const broadcast = flags.has('--broadcast');

const A = account('PRIVATE_KEY_A');
const B = account('PRIVATE_KEY_B');
const C = account('PRIVATE_KEY_C');
const policy = policyAddress();
const {abi} = compilePolicy();
const app = ADDRESSES.referenceApp;
const run = (n) => encodeFunctionData({abi: referenceAbi, functionName: 'run', args: [n]});

const report = {chainId: chain.id, policy, broadcast, startedAt: new Date().toISOString(), snapshots: {}, steps: []};
let failures = 0;

const stringify = (o) => JSON.stringify(o, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2);

function check(step, name, ok) {
  step.checks.push({name, ok});
  if (!ok) failures++;
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
}

const policyQuota = async (who, blockNumber) => {
  const [calls, spent, remaining] = await publicClient.readContract({
    address: policy, abi, functionName: 'getSenderQuota', args: [who], blockNumber,
  });
  return {calls, spent, remaining};
};
const challengeBudget = (who, blockNumber) =>
  publicClient.readContract({
    address: ADDRESSES.challengeSponsor, abi: challengeAbi, functionName: 'remainingBudgetWei', args: [who], blockNumber,
  });

async function snapshot() {
  const block = await publicClient.getBlockNumber();
  const out = {block};
  for (const [name, who] of [['A', A], ['B', B], ['C', C]]) {
    out[name] = {
      address: who.address,
      balanceWei: await publicClient.getBalance({address: who.address}),
      nonce: await publicClient.getTransactionCount({address: who.address}),
      policyQuota: await policyQuota(who.address),
      challengeBudgetWei: await challengeBudget(who.address),
    };
  }
  return out;
}

// ------------------------------------------------------------------ Part 1
async function context(sender, overrides = {}) {
  return {
    chainId: BigInt(chain.id),
    sender,
    nonce: BigInt(await publicClient.getTransactionCount({address: sender})),
    gasLimit: 200_000n,
    maxFeePerGas: await publicClient.getGasPrice(),
    effectivePriorityFeePerGas: 0n,
    calls: [{to: app, value: 0n, data: run(1n)}],
    payerData: '0x',
    ...overrides,
  };
}

async function direct(label, caller, ctx, expected) {
  const step = {part: 1, label, caller: caller.address, checks: []};
  report.steps.push(step);
  const [approved, code] = await publicClient.readContract({
    address: policy, abi, functionName: 'previewWillPay', args: [ctx],
  });
  const {result} = await publicClient.simulateContract({
    address: policy, abi, functionName: 'willPay', args: [ctx], account: caller,
  });
  Object.assign(step, {preview: {approved, reasonCode: code}, willPay: result});
  // previewWillPay assumes ctx.sender is the caller; only willPay can see a spoofed sender.
  const spoofed = caller.address !== ctx.sender;
  console.log(`\n${label}: willPay -> ${result}${spoofed ? ' (caller is not the named sender)' : ` (reason code ${code})`}`);
  check(step, `willPay returns ${expected}`, result === expected);
  if (!broadcast) return;

  const before = {A: await policyQuota(A.address), B: await policyQuota(B.address)};
  const hash = await walletFor(caller).writeContract({address: policy, abi, functionName: 'willPay', args: [ctx]});
  const receipt = await publicClient.waitForTransactionReceipt({hash, timeout: 90_000});
  const after = {A: await policyQuota(A.address), B: await policyQuota(B.address)};
  Object.assign(step, {hash, block: receipt.blockNumber, status: receipt.status, feeWei: receipt.gasUsed * receipt.effectiveGasPrice, before, after});
  console.log(`  ${EXPLORER}/tx/${hash}`);
  check(step, 'receipt succeeded', receipt.status === 'success');
  check(step, "B's quota unchanged", after.B.spent === before.B.spent);
  if (expected) check(step, "A's quota went down", after.A.spent > before.A.spent);
  else check(step, "A's quota unchanged", after.A.spent === before.A.spent);
}

// ------------------------------------------------------------------ Parts 2 and 3
async function rpc(method, params) {
  return publicClient.request({method, params});
}

async function sponsored(part, label, keyName, payer, n, expected) {
  const sender = account(keyName);
  const step = {part, label, sender: sender.address, payer, input: n, checks: []};
  report.steps.push(step);
  console.log(`\n${label}`);
  if (!broadcast) {
    console.log('  dry run: not sent');
    return step;
  }
  const data = run(n);
  const balanceBefore = await publicClient.getBalance({address: sender.address});
  const gasPrice = await publicClient.getGasPrice();
  let gasLimit = 150_000n;
  try {
    const estimate = BigInt(await rpc('eth_estimateGas', [{from: sender.address, to: app, data, payer, payerData: '0x'}]));
    gasLimit = (estimate * 12n) / 10n;
  } catch {
    // Reverting and refused calls cannot be estimated; use the fixed limit.
  }
  const signed = signSponsoredTransaction(new ethers.Wallet(process.env[keyName]), {
    chainId: BigInt(chain.id),
    nonce: BigInt(await publicClient.getTransactionCount({address: sender.address, blockTag: 'pending'})),
    maxPriorityFeePerGas: 0n,
    maxFeePerGas: gasPrice,
    gasLimit,
    to: app,
    data,
    payer,
  });
  const isChallenge = payer.toLowerCase() === ADDRESSES.challengeSponsor.toLowerCase();
  const budget = async (block) =>
    isChallenge ? challengeBudget(sender.address, block) : (await policyQuota(sender.address, block)).remaining;
  const budgetBefore = await budget();

  try {
    await rpc('eth_sendRawTransaction', [signed.raw]);
  } catch (err) {
    step.rejectedBeforeInclusion = err.shortMessage || err.message;
    console.log(`  RPC refused it: ${step.rejectedBeforeInclusion}`);
    check(step, 'transaction was included', false);
    return step;
  }
  const receipt = await publicClient.waitForTransactionReceipt({hash: signed.hash, timeout: 90_000});
  const raw = await rpc('eth_getTransactionReceipt', [signed.hash]);
  const balanceAfter = await publicClient.getBalance({address: sender.address});
  Object.assign(step, {
    hash: signed.hash,
    block: receipt.blockNumber,
    type: raw.type,
    status: receipt.status,
    gasUsed: receipt.gasUsed,
    feeWei: receipt.gasUsed * receipt.effectiveGasPrice,
    senderBalanceDeltaWei: balanceAfter - balanceBefore,
    budgetBeforeWei: budgetBefore,
    budgetAfterWei: await budget(receipt.blockNumber),
  });
  console.log(`  ${EXPLORER}/tx/${signed.hash}`);
  const spent = step.budgetBeforeWei - step.budgetAfterWei;
  check(step, 'type is 0x53', String(raw.type).toLowerCase() === toHex(0x53));
  if (expected === 'sponsored') {
    check(step, 'succeeded', receipt.status === 'success');
    check(step, 'sender paid nothing', step.senderBalanceDeltaWei === 0n);
    check(step, "sender's budget went down", spent > 0n);
  } else if (expected === 'reverted-but-sponsored') {
    check(step, 'target call reverted', receipt.status === 'reverted');
    check(step, 'sender paid nothing', step.senderBalanceDeltaWei === 0n);
    check(step, "sender's budget still went down", spent > 0n);
  } else {
    check(step, 'refused (status 0)', receipt.status === 'reverted');
    check(step, 'sender paid the fee', step.senderBalanceDeltaWei < 0n);
    check(step, 'no budget spent', spent === 0n);
  }
  return step;
}

// ------------------------------------------------------------------ run
console.log(`RPC ${new URL(RPC_URL).host} · policy ${policy} · ${broadcast ? 'BROADCAST' : 'dry run'}`);
if (await publicClient.getChainId() !== chain.id) throw new Error('RPC is not Pharos Atlantic (688689).');
if (!(await publicClient.getCode({address: policy}))) throw new Error(`No contract at ${policy}.`);
// The first snapshot is kept across reruns, as the submission needs the starting state.
const snapshotFile = path.join(ROOT, 'evidence', 'initial-snapshot.json');
const earlier = existsSync(snapshotFile) ? JSON.parse(readFileSync(snapshotFile, 'utf8')) : null;
if (earlier?.policy === policy) {
  report.snapshots.initial = earlier.snapshot;
} else {
  report.snapshots.initial = await snapshot();
  if (broadcast) {
    mkdirSync(path.dirname(snapshotFile), {recursive: true});
    writeFileSync(snapshotFile, `${stringify({policy, snapshot: report.snapshots.initial})}\n`);
  }
}

console.log('\n=== Part 1: your policy, identity and call isolation (self-paid willPay) ===');
await direct('A makes a permitted call', A, await context(A.address), true);
await direct("C claims to be A through payerData and sender", C, await context(A.address, {payerData: A.address}), false);
await direct('C asks as itself with no budget', C, await context(C.address), false);
await direct('A changes the target', A, await context(A.address, {calls: [{to: B.address, value: 0n, data: run(1n)}]}), false);
await direct('A changes the selector', A, await context(A.address, {calls: [{to: app, value: 0n, data: '0xdeadbeef'}]}), false);
await direct('A attaches value', A, await context(A.address, {calls: [{to: app, value: 1n, data: run(1n)}]}), false);
const cap = await publicClient.readContract({address: policy, abi, functionName: 'maxGasLimit'});
await direct('A exceeds the gas cap by 1', A, await context(A.address, {gasLimit: cap + 1n}), false);

console.log('\n=== Part 2: native 0x53 against ChallengeSponsor, fee attribution ===');
const sponsor = ADDRESSES.challengeSponsor;
const controlFile = path.join(ROOT, 'evidence', 'b-control.json');
const saved = existsSync(controlFile) ? JSON.parse(readFileSync(controlFile, 'utf8')) : null;
if (saved && saved.sender === B.address && !flags.has('--fresh-control')) {
  console.log(`\nAccount B control: reusing ${EXPLORER}/tx/${saved.hash}`);
  report.steps.push({...saved, reused: true});
} else {
  const control = await sponsored(2, 'Account B control: run(1)', 'PRIVATE_KEY_B', sponsor, 1n, 'sponsored');
  if (broadcast && control.hash && control.checks.every((c) => c.ok)) {
    mkdirSync(path.dirname(controlFile), {recursive: true});
    writeFileSync(controlFile, `${stringify(control)}\n`);
  }
}
await sponsored(2, 'A: run(0) reverts, quota is still spent', 'PRIVATE_KEY_A', sponsor, 0n, 'reverted-but-sponsored');
await sponsored(2, 'C: run(1) is refused, C pays', 'PRIVATE_KEY_C', sponsor, 1n, 'refused');

if (flags.has('--own-sponsor')) {
  console.log('\n=== Part 3: native 0x53 paid by your policy ===');
  await sponsored(3, 'A: run(1) paid by your policy', 'PRIVATE_KEY_A', policy, 1n, 'sponsored');
  await sponsored(3, 'C: run(1) refused by your policy', 'PRIVATE_KEY_C', policy, 1n, 'refused');
}

report.snapshots.final = await snapshot();

if (!broadcast) {
  console.log(`\nDry run finished with ${failures} failed check(s). Nothing was sent or written.`);
  process.exit(failures ? 1 : 0);
}

mkdirSync(path.join(ROOT, 'evidence'), {recursive: true});
writeFileSync(path.join(ROOT, 'evidence', 'run.json'), `${stringify(report)}\n`);

const snap = report.snapshots.initial;
const phrs = (w) => (w === undefined ? '' : formatEther(BigInt(w)));
const md = [
  '# Submission proof',
  '',
  `Generated by \`npm run verify -- --broadcast\` at ${report.startedAt}.`,
  `Policy: ${EXPLORER}/address/${policy}`,
  '',
  `## Initial snapshot (block ${snap.block})`,
  '',
  '| Account | Address | Balance | Budget on your policy | Budget on ChallengeSponsor |',
  '| --- | --- | --- | --- | --- |',
  ...['A', 'B', 'C'].map(
    (k) => `| ${k} | \`${snap[k].address}\` | ${phrs(snap[k].balanceWei)} | ${phrs(snap[k].policyQuota.remaining)} | ${phrs(snap[k].challengeBudgetWei)} |`,
  ),
  '',
  '## Transactions',
  '',
  '| Part | Step | Result | Fee | Sender balance change | Budget change | Transaction |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...report.steps.map((s) => {
    const ok = s.checks.every((c) => c.ok) ? 'as expected' : 'CHECK FAILED';
    const delta = s.budgetBeforeWei !== undefined ? phrs(BigInt(s.budgetAfterWei) - BigInt(s.budgetBeforeWei))
      : s.before ? phrs(BigInt(s.before.A.spent) - BigInt(s.after.A.spent)) + ' (A)' : '';
    const link = s.hash ? `[${s.hash.slice(0, 10)}…](${EXPLORER}/tx/${s.hash})` : s.rejectedBeforeInclusion || '';
    return `| ${s.part} | ${s.label}${s.reused ? ' (reused)' : ''} | ${ok} | ${phrs(s.feeWei)} | ${phrs(s.senderBalanceDeltaWei)} | ${delta} | ${link} |`;
  }),
  '',
  `Failed checks: ${failures}`,
  '',
  '## Fee attribution',
  '',
  'Part 1 transactions are ordinary self-paid calls: the caller pays the fee and only the policy quota moves.',
  'For Parts 2 and 3, read the table by row: a sender balance change of 0 with a budget decrease means the',
  'sponsor paid; a negative sender balance change with no budget change means the sender paid for a refusal.',
  '',
];
writeFileSync(path.join(ROOT, 'SUBMISSION_PROOF.md'), md.join('\n'));
console.log(`\nWrote SUBMISSION_PROOF.md and evidence/run.json. Failed checks: ${failures}.`);
process.exit(failures ? 1 : 0);
