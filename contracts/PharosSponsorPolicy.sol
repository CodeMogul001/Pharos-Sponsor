// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title PharosSponsorPolicy
 * @notice Reusable gas sponsorship policy contract for Pharos Atlantic Testnet (Chain ID: 688689)
 *         type-0x53 sponsored transactions.
 *
 * @dev Implements `willPay(PaymentContext calldata ctx)` returning `true` when the sponsor should
 *      cover gas for a transaction, or `false` (with a structured rejection event) when a policy
 *      rule is violated.
 *
 *      Rule set:
 *      1. Target contract & 4-byte function selector allowlist
 *      2. Per-call gas limit cap (`maxGasLimit`)
 *      3. Per-sender fixed-window rate limit (`rateLimitMaxCalls` per `rateLimitWindowSeconds`)
 *      4. Optional off-chain ECDSA voucher verification via `ctx.payerData`
 *      5. Optional `sponsorExecutor` guard so external callers cannot grief a user's rate-limit quota
 *
 *      Boundary Testing Guide (Foundry / Hardhat / UI Simulator):
 *      - Allowed vs Disallowed Calls:
 *        Call `willPay` with an allowlisted (target, selector) -> returns true & emits SponsorshipApproved.
 *        Flip selector by 1 byte or use an unapproved target -> returns false & emits SponsorshipRejected (code 2 or 3).
 *      - Gas Cap Boundary:
 *        Set `maxGasLimit = 300_000`. Test `ctx.gasLimit = 300_000` (passes) vs `300_001` (rejected, code 4).
 *      - Rate Limit Boundary:
 *        Set `rateLimitMaxCalls = 3`, `rateLimitWindowSeconds = 3600`.
 *        Calls 1..3 within the window pass (`windowCount` 1, 2, 3); call 4 is rejected (code 5).
 *        Advance `vm.warp(block.timestamp + 3600)` -> next call resets window and passes (`windowCount = 1`).
 *      - Voucher Boundary:
 *        Enable `voucherRequired = true` with `voucherSigner`.
 *        Test empty `payerData` (rejected, code 6), expired `validUntil < block.timestamp` (rejected, code 7),
 *        wrong signer or mutated `ctx.gasLimit`/`ctx.nonce` (rejected, code 8), valid voucher (passes).
 */
contract PharosSponsorPolicy {
    // =========================================================================
    // Types & Constants
    // =========================================================================

    /// @notice Standard 8-field PaymentContext for Pharos type-0x53 sponsored transactions.
    /// @dev ADJUSTABLE FIELD LAYOUT: If the Pharos node / entry contract you integrate with orders
    ///      or types these 8 fields differently, update this struct and `voucherDigest()` to match.
    struct PaymentContext {
        address sender;       // 1. Account initiating the sponsored call
        address target;       // 2. Destination contract address
        bytes4 selector;      // 3. 4-byte function selector (bytes4(calldata[:4]))
        uint256 gasLimit;     // 4. Gas limit requested by the transaction
        uint256 maxFeePerGas; // 5. Maximum gas price (wei) declared on the type-0x53 tx
        uint256 value;        // 6. Native PHRS value (wei) sent with the call
        uint256 nonce;        // 7. Sender nonce for replay protection
        bytes payerData;      // 8. Sponsor payload: ABI-encoded (uint256 validUntil, bytes signature)
    }

    struct RateWindow {
        uint64 windowStart;
        uint64 count;
    }

    struct TargetAllowlistEntry {
        address target;
        bool allowed;
        bytes4[] selectors;
    }

    /// @notice Rejection reason codes emitted in `SponsorshipRejected`
    uint8 public constant REASON_PAUSED = 1;
    uint8 public constant REASON_TARGET_NOT_ALLOWED = 2;
    uint8 public constant REASON_SELECTOR_NOT_ALLOWED = 3;
    uint8 public constant REASON_GAS_LIMIT_EXCEEDED = 4;
    uint8 public constant REASON_RATE_LIMIT_EXCEEDED = 5;
    uint8 public constant REASON_VOUCHER_MISSING_OR_MALFORMED = 6;
    uint8 public constant REASON_VOUCHER_EXPIRED = 7;
    uint8 public constant REASON_VOUCHER_INVALID_SIGNER = 8;
    uint8 public constant REASON_VOUCHER_ALREADY_USED = 9;
    uint8 public constant REASON_UNAUTHORIZED_EXECUTOR = 10;

    // =========================================================================
    // Storage
    // =========================================================================

    address public owner;
    address public pendingOwner;
    bool public paused;

    /// @notice Optional address of the Pharos type-0x53 fee-payer / executor.
    /// @dev When set to `address(0)`, any caller may invoke `willPay` (useful on testnets / local sims).
    ///      In production, set this to the Pharos protocol sponsor executor to prevent quota griefing.
    address public sponsorExecutor;

    /// @notice Rule 1: Allowlist for target contracts and (target, selector) pairs
    mapping(address => bool) public allowedTargets;
    mapping(address => mapping(bytes4 => bool)) public allowedSelectors;
    address[] private _trackedTargets;
    mapping(address => bool) private _isTrackedTarget;
    mapping(address => bytes4[]) private _trackedSelectors;
    mapping(address => mapping(bytes4 => bool)) private _isTrackedSelector;

    /// @notice Rule 2: Per-call gas limit cap
    uint256 public maxGasLimit;

    /// @notice Rule 3: Simple per-sender fixed-window rate limit
    uint256 public rateLimitMaxCalls;
    uint256 public rateLimitWindowSeconds;
    mapping(address => RateWindow) public senderUsage;

    /// @notice Rule 4: Optional signature / voucher verification via `ctx.payerData`
    bool public voucherRequired;
    address public voucherSigner;
    mapping(bytes32 => bool) public usedVouchers;

    // =========================================================================
    // Events
    // =========================================================================

    event SponsorshipApproved(
        address indexed sender,
        address indexed target,
        bytes4 indexed selector,
        uint256 gasLimit,
        uint256 windowCount
    );

    event SponsorshipRejected(
        address indexed sender,
        address indexed target,
        bytes4 indexed selector,
        uint256 gasLimit,
        uint8 reasonCode,
        string reason
    );

    event TargetAllowlistUpdated(address indexed target, bool allowed);
    event SelectorAllowlistUpdated(address indexed target, bytes4 indexed selector, bool allowed);
    event GasCapUpdated(uint256 previousMaxGasLimit, uint256 newMaxGasLimit);
    event RateLimitUpdated(uint256 maxCalls, uint256 windowSeconds);
    event VoucherConfigUpdated(bool required, address indexed signer);
    event SponsorExecutorUpdated(address indexed executor);
    event PausedStateChanged(bool paused);
    event OwnershipTransferStarted(address indexed currentOwner, address indexed pendingOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    // =========================================================================
    // Errors & Modifiers
    // =========================================================================

    error NotOwner();
    error ZeroAddress();
    error InvalidRateWindow();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    // =========================================================================
    // Constructor
    // =========================================================================

    /**
     * @param initialOwner Admin address controlling policy configuration
     * @param initialMaxGasLimit Initial per-call gas limit cap (e.g. 500_000)
     * @param initialRateLimitMaxCalls Max sponsored calls per sender per window (0 disables rate limit)
     * @param initialRateLimitWindowSeconds Window duration in seconds (e.g. 3600 for 1 hour)
     * @param initialVoucherRequired Whether `ctx.payerData` must carry a valid voucher signature
     * @param initialVoucherSigner Off-chain signer address for vouchers (can be address(0) if optional)
     */
    constructor(
        address initialOwner,
        uint256 initialMaxGasLimit,
        uint256 initialRateLimitMaxCalls,
        uint256 initialRateLimitWindowSeconds,
        bool initialVoucherRequired,
        address initialVoucherSigner
    ) {
        if (initialOwner == address(0)) revert ZeroAddress();
        if (initialRateLimitMaxCalls > 0 && initialRateLimitWindowSeconds == 0) {
            revert InvalidRateWindow();
        }

        owner = initialOwner;
        maxGasLimit = initialMaxGasLimit;
        rateLimitMaxCalls = initialRateLimitMaxCalls;
        rateLimitWindowSeconds = initialRateLimitWindowSeconds;
        voucherRequired = initialVoucherRequired;
        voucherSigner = initialVoucherSigner;

        emit OwnershipTransferred(address(0), initialOwner);
        emit GasCapUpdated(0, initialMaxGasLimit);
        emit RateLimitUpdated(initialRateLimitMaxCalls, initialRateLimitWindowSeconds);
        emit VoucherConfigUpdated(initialVoucherRequired, initialVoucherSigner);
    }

    // =========================================================================
    // Core Sponsorship Entrypoint (Type-0x53)
    // =========================================================================

    /**
     * @notice Evaluates whether the sponsor will pay gas for a type-0x53 transaction.
     * @dev Returns `false` instead of reverting on policy violations so callers receive a clean
     *      boolean decision and an on-chain `SponsorshipRejected` event.
     */
    function willPay(PaymentContext calldata ctx) external returns (bool) {
        if (sponsorExecutor != address(0) && msg.sender != sponsorExecutor) {
            emit SponsorshipRejected(
                ctx.sender,
                ctx.target,
                ctx.selector,
                ctx.gasLimit,
                REASON_UNAUTHORIZED_EXECUTOR,
                "Unauthorized sponsor executor"
            );
            return false;
        }

        (bool ok, uint8 reasonCode, string memory reason, bytes32 voucherHash, bool hasVoucher) =
            _evaluatePolicy(ctx);

        if (!ok) {
            emit SponsorshipRejected(
                ctx.sender,
                ctx.target,
                ctx.selector,
                ctx.gasLimit,
                reasonCode,
                reason
            );
            return false;
        }

        // Consume voucher once approved (if one was provided & verified)
        if (hasVoucher) {
            usedVouchers[voucherHash] = true;
        }

        // Update fixed-window rate limit counter on approval
        uint256 newCount = _recordApprovedCall(ctx.sender);

        emit SponsorshipApproved(
            ctx.sender,
            ctx.target,
            ctx.selector,
            ctx.gasLimit,
            newCount
        );
        return true;
    }

    /**
     * @notice Pure view dry-run of `willPay` without mutating rate-limit or voucher state.
     * @dev Ideal for pre-flight UI simulation and `eth_call` checks.
     */
    function previewWillPay(PaymentContext calldata ctx)
        external
        view
        returns (bool approved, uint8 reasonCode, string memory reason)
    {
        (bool ok, uint8 code, string memory msgStr, , ) = _evaluatePolicy(ctx);
        return (ok, code, msgStr);
    }

    // =========================================================================
    // Internal Policy Evaluation
    // =========================================================================

    function _evaluatePolicy(PaymentContext calldata ctx)
        internal
        view
        returns (
            bool ok,
            uint8 reasonCode,
            string memory reason,
            bytes32 voucherHash,
            bool hasVoucher
        )
    {
        if (paused) {
            return (false, REASON_PAUSED, "Sponsorship policy is paused", bytes32(0), false);
        }

        // 1. Target contract & selector allowlist
        if (!allowedTargets[ctx.target]) {
            return (false, REASON_TARGET_NOT_ALLOWED, "Target contract not allowlisted", bytes32(0), false);
        }
        if (!allowedSelectors[ctx.target][ctx.selector]) {
            return (false, REASON_SELECTOR_NOT_ALLOWED, "Function selector not allowlisted", bytes32(0), false);
        }

        // 2. Per-call gas limit cap
        if (ctx.gasLimit == 0 || ctx.gasLimit > maxGasLimit) {
            return (false, REASON_GAS_LIMIT_EXCEEDED, "Gas limit exceeds policy cap", bytes32(0), false);
        }

        // 3. Per-sender fixed-window rate limit
        if (rateLimitMaxCalls > 0 && rateLimitWindowSeconds > 0) {
            RateWindow memory usage = senderUsage[ctx.sender];
            bool windowActive =
                usage.windowStart != 0 &&
                block.timestamp < uint256(usage.windowStart) + rateLimitWindowSeconds;

            if (windowActive && uint256(usage.count) >= rateLimitMaxCalls) {
                return (false, REASON_RATE_LIMIT_EXCEEDED, "Sender rate limit exceeded", bytes32(0), false);
            }
        }

        // 4. Optional ECDSA voucher check using `ctx.payerData`
        bool shouldCheckVoucher = voucherRequired || (ctx.payerData.length > 0 && voucherSigner != address(0));
        if (shouldCheckVoucher) {
            (bool vOk, uint8 vCode, string memory vReason, bytes32 vDigest) = _verifyVoucher(ctx);
            if (!vOk) {
                return (false, vCode, vReason, bytes32(0), false);
            }
            return (true, 0, "Approved", vDigest, true);
        }

        return (true, 0, "Approved", bytes32(0), false);
    }

    function _recordApprovedCall(address sender) internal returns (uint256) {
        if (rateLimitMaxCalls == 0 || rateLimitWindowSeconds == 0) {
            return 0;
        }

        RateWindow storage usage = senderUsage[sender];
        if (
            usage.windowStart == 0 ||
            block.timestamp >= uint256(usage.windowStart) + rateLimitWindowSeconds
        ) {
            usage.windowStart = uint64(block.timestamp);
            usage.count = 1;
            return 1;
        }

        usage.count += 1;
        return uint256(usage.count);
    }

    /**
     * @notice Computes the canonical voucher digest signed by `voucherSigner`.
     * @dev Bound to chainId, policy contract address, sender, target, selector, gasLimit, nonce, and validUntil.
     */
    function voucherDigest(
        address sender,
        address target,
        bytes4 selector,
        uint256 gasLimit,
        uint256 nonce,
        uint256 validUntil
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                block.chainid,
                address(this),
                sender,
                target,
                selector,
                gasLimit,
                nonce,
                validUntil
            )
        );
    }

    function _verifyVoucher(PaymentContext calldata ctx)
        internal
        view
        returns (bool ok, uint8 reasonCode, string memory reason, bytes32 digest)
    {
        // Expected ABI-encoded layout for `payerData`: abi.encode(uint256 validUntil, bytes signature)
        // Minimum encoded size: 32 (validUntil) + 32 (offset) + 32 (sigLength) + 65 (sig bytes) = 161 bytes.
        if (voucherSigner == address(0) || ctx.payerData.length < 161) {
            return (false, REASON_VOUCHER_MISSING_OR_MALFORMED, "Missing or malformed payerData voucher", bytes32(0));
        }

        bytes calldata data = ctx.payerData;
        uint256 validUntil;
        uint256 sigOffset;
        assembly {
            validUntil := calldataload(data.offset)
            sigOffset := calldataload(add(data.offset, 32))
        }

        if (sigOffset != 64 || data.length < sigOffset + 32) {
            return (false, REASON_VOUCHER_MISSING_OR_MALFORMED, "Malformed voucher offset", bytes32(0));
        }

        uint256 sigLen;
        assembly {
            sigLen := calldataload(add(data.offset, sigOffset))
        }

        if (sigLen != 65 || data.length < sigOffset + 32 + 65) {
            return (false, REASON_VOUCHER_MISSING_OR_MALFORMED, "Voucher signature must be 65 bytes", bytes32(0));
        }

        if (block.timestamp > validUntil) {
            return (false, REASON_VOUCHER_EXPIRED, "Voucher expired", bytes32(0));
        }

        digest = voucherDigest(
            ctx.sender,
            ctx.target,
            ctx.selector,
            ctx.gasLimit,
            ctx.nonce,
            validUntil
        );

        if (usedVouchers[digest]) {
            return (false, REASON_VOUCHER_ALREADY_USED, "Voucher already redeemed", bytes32(0));
        }

        bytes32 r;
        bytes32 s;
        uint8 v;
        uint256 sigDataStart = sigOffset + 32;
        assembly {
            r := calldataload(add(data.offset, sigDataStart))
            s := calldataload(add(data.offset, add(sigDataStart, 32)))
            v := byte(0, calldataload(add(data.offset, add(sigDataStart, 64))))
        }

        if (v < 27) {
            v += 27;
        }
        if (v != 27 && v != 28) {
            return (false, REASON_VOUCHER_INVALID_SIGNER, "Invalid signature v value", bytes32(0));
        }
        // Reject malleable signatures (EIP-2)
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) {
            return (false, REASON_VOUCHER_INVALID_SIGNER, "Malleable signature s value", bytes32(0));
        }

        bytes32 ethSignedHash = keccak256(
            abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)
        );
        address recovered = ecrecover(ethSignedHash, v, r, s);
        if (recovered == address(0) || recovered != voucherSigner) {
            return (false, REASON_VOUCHER_INVALID_SIGNER, "Voucher signer mismatch", bytes32(0));
        }

        return (true, 0, "Valid voucher", digest);
    }

    // =========================================================================
    // Admin Configuration
    // =========================================================================

    function setAllowedTarget(address target, bool allowed) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        allowedTargets[target] = allowed;
        if (!_isTrackedTarget[target]) {
            _isTrackedTarget[target] = true;
            _trackedTargets.push(target);
        }
        emit TargetAllowlistUpdated(target, allowed);
    }

    function setAllowedSelector(address target, bytes4 selector, bool allowed) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        if (!_isTrackedTarget[target]) {
            _isTrackedTarget[target] = true;
            _trackedTargets.push(target);
        }
        if (!_isTrackedSelector[target][selector]) {
            _isTrackedSelector[target][selector] = true;
            _trackedSelectors[target].push(selector);
        }
        allowedSelectors[target][selector] = allowed;
        emit SelectorAllowlistUpdated(target, selector, allowed);
    }

    /// @notice Convenience helper to enable a target and multiple selectors in one transaction.
    function allowTargetWithSelectors(address target, bytes4[] calldata selectors) external onlyOwner {
        if (target == address(0)) revert ZeroAddress();
        allowedTargets[target] = true;
        if (!_isTrackedTarget[target]) {
            _isTrackedTarget[target] = true;
            _trackedTargets.push(target);
        }
        emit TargetAllowlistUpdated(target, true);

        for (uint256 i = 0; i < selectors.length; i++) {
            bytes4 sel = selectors[i];
            if (!_isTrackedSelector[target][sel]) {
                _isTrackedSelector[target][sel] = true;
                _trackedSelectors[target].push(sel);
            }
            allowedSelectors[target][sel] = true;
            emit SelectorAllowlistUpdated(target, sel, true);
        }
    }

    function setMaxGasLimit(uint256 newMaxGasLimit) external onlyOwner {
        uint256 prev = maxGasLimit;
        maxGasLimit = newMaxGasLimit;
        emit GasCapUpdated(prev, newMaxGasLimit);
    }

    function setRateLimit(uint256 maxCalls, uint256 windowSeconds) external onlyOwner {
        if (maxCalls > 0 && windowSeconds == 0) revert InvalidRateWindow();
        rateLimitMaxCalls = maxCalls;
        rateLimitWindowSeconds = windowSeconds;
        emit RateLimitUpdated(maxCalls, windowSeconds);
    }

    function setVoucherConfig(bool required, address signer) external onlyOwner {
        voucherRequired = required;
        voucherSigner = signer;
        emit VoucherConfigUpdated(required, signer);
    }

    function setSponsorExecutor(address executor) external onlyOwner {
        sponsorExecutor = executor;
        emit SponsorExecutorUpdated(executor);
    }

    function setPaused(bool _paused) external onlyOwner {
        paused = _paused;
        emit PausedStateChanged(_paused);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert NotOwner();
        address prev = owner;
        owner = pendingOwner;
        pendingOwner = address(0);
        emit OwnershipTransferred(prev, owner);
    }

    // =========================================================================
    // View Helpers for UI & Diagnostics
    // =========================================================================

    function getAllowlist() external view returns (TargetAllowlistEntry[] memory entries) {
        uint256 len = _trackedTargets.length;
        entries = new TargetAllowlistEntry[](len);
        for (uint256 i = 0; i < len; i++) {
            address t = _trackedTargets[i];
            bytes4[] memory allSels = _trackedSelectors[t];
            uint256 activeCount = 0;
            for (uint256 j = 0; j < allSels.length; j++) {
                if (allowedSelectors[t][allSels[j]]) {
                    activeCount++;
                }
            }
            bytes4[] memory activeSels = new bytes4[](activeCount);
            uint256 idx = 0;
            for (uint256 j = 0; j < allSels.length; j++) {
                if (allowedSelectors[t][allSels[j]]) {
                    activeSels[idx++] = allSels[j];
                }
            }
            entries[i] = TargetAllowlistEntry({
                target: t,
                allowed: allowedTargets[t],
                selectors: activeSels
            });
        }
    }

    function getSenderQuota(address sender)
        external
        view
        returns (
            uint256 usedInWindow,
            uint256 remainingInWindow,
            uint256 windowResetAt
        )
    {
        if (rateLimitMaxCalls == 0 || rateLimitWindowSeconds == 0) {
            return (0, type(uint256).max, 0);
        }
        RateWindow memory usage = senderUsage[sender];
        if (
            usage.windowStart == 0 ||
            block.timestamp >= uint256(usage.windowStart) + rateLimitWindowSeconds
        ) {
            return (0, rateLimitMaxCalls, block.timestamp + rateLimitWindowSeconds);
        }
        uint256 used = uint256(usage.count);
        uint256 rem = used >= rateLimitMaxCalls ? 0 : rateLimitMaxCalls - used;
        return (used, rem, uint256(usage.windowStart) + rateLimitWindowSeconds);
    }
}
