// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ISponsor, ISponsorRegistry} from "./interfaces/ISponsor.sol";

/**
 * @title PharosSponsorPolicy
 * @notice Reusable sponsor policy for Pharos Atlantic type-0x53 sponsored transactions.
 *
 * A transaction is sponsored only if all of these hold:
 *   - the caller is the sender named in the context, on this chain, and the policy is not paused
 *   - exactly one call, zero value, to an allowlisted (target, selector)
 *   - gasLimit and maxFeePerGas within their caps
 *   - optional voucher signed by `voucherSigner`, bound to this exact transaction
 *   - the sender's call count and wei budget for the current period are not exhausted
 *
 * Atlantic rules this contract follows:
 *   - `willPay` reads no block clock and makes no contract calls (only the ecrecover precompile).
 *     Periods therefore advance when the owner calls `newPeriod()`.
 *   - `willPay` writes only slots belonging to the sender, so different senders stay parallel.
 *   - A refusal returns `false`. On a native 0x53 transaction the chain drops the events of a
 *     refused frame; use `previewWillPay` to read the reason.
 */
contract PharosSponsorPolicy is ISponsor {
    // ---------------------------------------------------------------- reason codes
    uint8 public constant OK = 0;
    uint8 public constant PAUSED = 1;
    uint8 public constant TARGET_NOT_ALLOWED = 2;
    uint8 public constant SELECTOR_NOT_ALLOWED = 3;
    uint8 public constant GAS_LIMIT_EXCEEDED = 4;
    uint8 public constant CALL_QUOTA_EXCEEDED = 5;
    uint8 public constant VOUCHER_MALFORMED = 6;
    uint8 public constant VOUCHER_EXPIRED = 7;
    uint8 public constant VOUCHER_BAD_SIGNER = 8;
    uint8 public constant VOUCHER_USED = 9;
    uint8 public constant SENDER_MISMATCH = 10;
    uint8 public constant WRONG_CHAIN = 11;
    uint8 public constant NOT_SINGLE_CALL = 12;
    uint8 public constant NONZERO_VALUE = 13;
    uint8 public constant FEE_TOO_HIGH = 14;
    uint8 public constant BUDGET_EXCEEDED = 15;

    // ---------------------------------------------------------------- types
    struct Usage {
        uint64 period;
        uint64 calls;
        uint128 spentWei;
    }

    struct Budget {
        bool custom;
        uint128 amountWei;
    }

    struct TargetAllowlistEntry {
        address target;
        bool allowed;
        bytes4[] selectors;
    }

    // ---------------------------------------------------------------- storage
    ISponsorRegistry public immutable registry;

    address public owner;
    address public pendingOwner;
    bool public paused;

    uint64 public maxGasLimit;
    uint128 public maxFeePerGasCap;
    /// @notice Sponsored calls per sender per period. 0 means no count limit.
    uint64 public maxCallsPerPeriod;
    /// @notice Wei of upfront reservation (gasLimit * maxFeePerGas) per sender per period.
    ///         0 means only senders given their own budget are sponsored.
    uint128 public defaultBudgetWei;
    uint64 public currentPeriod = 1;

    bool public voucherRequired;
    address public voucherSigner;

    mapping(address => bool) public allowedTargets;
    mapping(address => mapping(bytes4 => bool)) public allowedSelectors;
    address[] private _targets;
    mapping(address => bool) private _isTracked;
    mapping(address => bytes4[]) private _selectors;
    mapping(address => mapping(bytes4 => bool)) private _isTrackedSelector;

    mapping(address => Budget) public budgets;
    mapping(address => Usage) public usage;
    mapping(address => mapping(bytes32 => bool)) public usedVouchers;

    // ---------------------------------------------------------------- events
    event SponsorshipApproved(
        address indexed sender,
        address indexed target,
        bytes4 indexed selector,
        uint256 gasLimit,
        uint256 reservedWei,
        uint256 remainingWei
    );
    event SponsorshipRejected(
        address indexed sender,
        address indexed target,
        bytes4 indexed selector,
        uint256 gasLimit,
        uint8 reasonCode
    );
    event TargetAllowlistUpdated(address indexed target, bool allowed);
    event SelectorAllowlistUpdated(address indexed target, bytes4 indexed selector, bool allowed);
    event LimitsUpdated(uint64 maxGasLimit, uint128 maxFeePerGasCap, uint64 maxCallsPerPeriod, uint128 defaultBudgetWei);
    event BudgetSet(address indexed account, uint128 amountWei);
    event PeriodStarted(uint64 period);
    event VoucherConfigUpdated(bool required, address indexed signer);
    event PausedStateChanged(bool paused);
    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    error NotOwner();
    error ZeroAddress();
    error TransferFailed();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(
        address registry_,
        address owner_,
        uint64 maxGasLimit_,
        uint128 maxFeePerGasCap_,
        uint64 maxCallsPerPeriod_,
        uint128 defaultBudgetWei_
    ) {
        if (registry_ == address(0) || owner_ == address(0)) revert ZeroAddress();
        registry = ISponsorRegistry(registry_);
        owner = owner_;
        emit OwnershipTransferred(address(0), owner_);
        _setLimits(maxGasLimit_, maxFeePerGasCap_, maxCallsPerPeriod_, defaultBudgetWei_);
    }

    // ---------------------------------------------------------------- sponsorship

    /// @inheritdoc ISponsor
    function willPay(PaymentContext calldata ctx) external returns (bool) {
        (address target, bytes4 selector) = _head(ctx);

        // The node calls as the sender. Anyone else could only be spending another user's quota.
        uint8 code = msg.sender == ctx.sender ? _evaluate(ctx) : SENDER_MISMATCH;
        if (code != OK) {
            emit SponsorshipRejected(ctx.sender, target, selector, ctx.gasLimit, code);
            return false;
        }

        uint128 reserve = uint128(uint256(ctx.gasLimit) * ctx.maxFeePerGas);
        (uint64 calls, uint128 spent) = _currentUsage(msg.sender);
        usage[msg.sender] = Usage(currentPeriod, calls + 1, spent + reserve);
        if (voucherRequired) usedVouchers[msg.sender][_digestOf(ctx, _voucherPeriod(ctx.payerData))] = true;

        emit SponsorshipApproved(
            msg.sender, target, selector, ctx.gasLimit, reserve, budgetOf(msg.sender) - spent - reserve
        );
        return true;
    }

    /// @notice The decision `willPay` would make if `ctx.sender` sent `ctx` now. Writes nothing.
    function previewWillPay(PaymentContext calldata ctx) external view returns (bool approved, uint8 reasonCode) {
        reasonCode = _evaluate(ctx);
        approved = reasonCode == OK;
    }

    function _head(PaymentContext calldata ctx) private pure returns (address target, bytes4 selector) {
        if (ctx.calls.length == 0) return (address(0), bytes4(0));
        Call calldata c = ctx.calls[0];
        target = c.to;
        if (c.data.length >= 4) selector = bytes4(c.data[:4]);
    }

    function _evaluate(PaymentContext calldata ctx) private view returns (uint8) {
        if (paused) return PAUSED;
        if (ctx.chainId != block.chainid) return WRONG_CHAIN;
        if (ctx.calls.length != 1) return NOT_SINGLE_CALL;

        Call calldata c = ctx.calls[0];
        if (!allowedTargets[c.to]) return TARGET_NOT_ALLOWED;
        if (c.data.length < 4 || !allowedSelectors[c.to][bytes4(c.data[:4])]) return SELECTOR_NOT_ALLOWED;
        if (c.value != 0) return NONZERO_VALUE;
        if (ctx.gasLimit == 0 || ctx.gasLimit > maxGasLimit) return GAS_LIMIT_EXCEEDED;
        if (ctx.maxFeePerGas > maxFeePerGasCap) return FEE_TOO_HIGH;

        if (voucherRequired) {
            uint8 code = _checkVoucher(ctx);
            if (code != OK) return code;
        }

        (uint64 calls, uint128 spent) = _currentUsage(ctx.sender);
        if (maxCallsPerPeriod != 0 && calls >= maxCallsPerPeriod) return CALL_QUOTA_EXCEEDED;

        // Cannot overflow: gasLimit is 64 bits and maxFeePerGas is at most 128 bits here.
        uint256 reserve = uint256(ctx.gasLimit) * ctx.maxFeePerGas;
        uint256 budget = budgetOf(ctx.sender);
        if (budget == 0 || spent + reserve > budget) return BUDGET_EXCEEDED;

        return OK;
    }

    function _currentUsage(address sender) private view returns (uint64 calls, uint128 spent) {
        Usage storage u = usage[sender];
        if (u.period == currentPeriod) return (u.calls, u.spentWei);
    }

    // ---------------------------------------------------------------- vouchers

    /// @notice Digest the voucher signer signs (as an EIP-191 message) for one exact transaction.
    function voucherDigest(PaymentContext calldata ctx, uint64 validThroughPeriod) external view returns (bytes32) {
        return _digestOf(ctx, validThroughPeriod);
    }

    function _digestOf(PaymentContext calldata ctx, uint64 validThroughPeriod) private view returns (bytes32) {
        Call calldata c = ctx.calls[0];
        return keccak256(
            abi.encode(
                block.chainid,
                address(this),
                ctx.sender,
                ctx.nonce,
                ctx.gasLimit,
                ctx.maxFeePerGas,
                c.to,
                keccak256(c.data),
                validThroughPeriod
            )
        );
    }

    /// @dev payerData = abi.encode(uint64 validThroughPeriod, bytes signature65): 192 bytes.
    function _voucherPeriod(bytes calldata data) private pure returns (uint64) {
        return uint64(uint256(bytes32(data[0:32])));
    }

    /// @dev Never reverts on bad input, so a malformed voucher is a clean refusal.
    function _checkVoucher(PaymentContext calldata ctx) private view returns (uint8) {
        bytes calldata d = ctx.payerData;
        if (
            d.length != 192 || uint256(bytes32(d[0:32])) > type(uint64).max || uint256(bytes32(d[32:64])) != 64
                || uint256(bytes32(d[64:96])) != 65
        ) return VOUCHER_MALFORMED;

        uint64 validThrough = _voucherPeriod(d);
        if (currentPeriod > validThrough) return VOUCHER_EXPIRED;

        bytes32 digest = _digestOf(ctx, validThrough);
        if (usedVouchers[ctx.sender][digest]) return VOUCHER_USED;

        bytes32 r = bytes32(d[96:128]);
        bytes32 s = bytes32(d[128:160]);
        uint8 v = uint8(d[160]);
        // Reject malleable signatures (EIP-2).
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return VOUCHER_BAD_SIGNER;
        }
        address recovered =
            ecrecover(keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)), v, r, s);
        if (recovered == address(0) || recovered != voucherSigner) return VOUCHER_BAD_SIGNER;
        return OK;
    }

    // ---------------------------------------------------------------- views

    function budgetOf(address account) public view returns (uint256) {
        Budget storage b = budgets[account];
        return b.custom ? b.amountWei : defaultBudgetWei;
    }

    function getSenderQuota(address sender)
        external
        view
        returns (uint256 callsUsed, uint256 spentWei, uint256 remainingWei)
    {
        (uint64 calls, uint128 spent) = _currentUsage(sender);
        uint256 budget = budgetOf(sender);
        return (calls, spent, budget > spent ? budget - spent : 0);
    }

    function getAllowlist() external view returns (TargetAllowlistEntry[] memory entries) {
        entries = new TargetAllowlistEntry[](_targets.length);
        for (uint256 i = 0; i < _targets.length; i++) {
            address t = _targets[i];
            bytes4[] storage all = _selectors[t];
            bytes4[] memory active = new bytes4[](all.length);
            uint256 n;
            for (uint256 j = 0; j < all.length; j++) {
                if (allowedSelectors[t][all[j]]) active[n++] = all[j];
            }
            assembly {
                mstore(active, n)
            }
            entries[i] = TargetAllowlistEntry(t, allowedTargets[t], active);
        }
    }

    // ---------------------------------------------------------------- admin

    function setAllowedTarget(address target, bool allowed) public onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        _track(target);
        allowedTargets[target] = allowed;
        emit TargetAllowlistUpdated(target, allowed);
    }

    function setAllowedSelector(address target, bytes4 selector, bool allowed) public onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        _track(target);
        if (!_isTrackedSelector[target][selector]) {
            _isTrackedSelector[target][selector] = true;
            _selectors[target].push(selector);
        }
        allowedSelectors[target][selector] = allowed;
        emit SelectorAllowlistUpdated(target, selector, allowed);
    }

    function allowTargetWithSelectors(address target, bytes4[] calldata selectors) external onlyOwner {
        setAllowedTarget(target, true);
        for (uint256 i = 0; i < selectors.length; i++) {
            setAllowedSelector(target, selectors[i], true);
        }
    }

    function _track(address target) private {
        if (!_isTracked[target]) {
            _isTracked[target] = true;
            _targets.push(target);
        }
    }

    function setLimits(uint64 gasCap, uint128 feeCap, uint64 callsPerPeriod, uint128 budgetWei) external onlyOwner {
        _setLimits(gasCap, feeCap, callsPerPeriod, budgetWei);
    }

    function _setLimits(uint64 gasCap, uint128 feeCap, uint64 callsPerPeriod, uint128 budgetWei) private {
        maxGasLimit = gasCap;
        maxFeePerGasCap = feeCap;
        maxCallsPerPeriod = callsPerPeriod;
        defaultBudgetWei = budgetWei;
        emit LimitsUpdated(gasCap, feeCap, callsPerPeriod, budgetWei);
    }

    /// @notice Gives one account its own budget. 0 blocks the account.
    function setBudget(address account, uint128 amountWei) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        budgets[account] = Budget(true, amountWei);
        emit BudgetSet(account, amountWei);
    }

    /// @notice Resets every sender's call count and spend.
    function newPeriod() external onlyOwner {
        currentPeriod += 1;
        emit PeriodStarted(currentPeriod);
    }

    function setVoucherConfig(bool required, address signer) external onlyOwner {
        if (required && signer == address(0)) revert ZeroAddress();
        voucherRequired = required;
        voucherSigner = signer;
        emit VoucherConfigUpdated(required, signer);
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedStateChanged(paused_);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        emit OwnershipTransferred(owner, pendingOwner);
        owner = pendingOwner;
        pendingOwner = address(0);
    }

    // ---------------------------------------------------------------- vault (SponsorRegistry)

    /// @notice Set before locking funds. A new sponsor's cap is 0.
    function setVaultMaxGasPrice(uint256 priceWei) external onlyOwner {
        registry.setMaxGasPrice(priceWei);
    }

    function fundAndLock() external payable onlyOwner {
        registry.lockFor{value: msg.value}(address(this));
    }

    function lockedBalance() external view returns (uint256) {
        return registry.lockedBalanceOf(address(this));
    }

    /// @notice Starts a full exit. Sponsorship stops while it is pending.
    function requestVaultExit() external onlyOwner {
        registry.withdraw(registry.lockedBalanceOf(address(this)));
    }

    /// @notice Claims a matured exit and forwards everything held to the owner.
    function claimVaultExit() external onlyOwner {
        registry.claim();
        (bool ok,) = owner.call{value: address(this).balance}("");
        if (!ok) revert TransferFailed();
    }

    receive() external payable {}
}
