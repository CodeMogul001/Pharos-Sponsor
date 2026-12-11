// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "../PharosSponsorPolicy.sol";

interface Vm {
    function warp(uint256 newTimestamp) external;
    function prank(address msgSender) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256 privateKey) external returns (address);
}

/**
 * @title PharosSponsorPolicyTest
 * @notice Boundary-case test suite for PharosSponsorPolicy (compatible with Foundry `forge test`).
 * @dev Run with: `forge test -vvv`
 */
contract PharosSponsorPolicyTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    PharosSponsorPolicy policy;

    uint256 constant SIGNER_PK = 0xA11CE;
    address signer;
    address owner = address(0x1001);
    address userA = address(0x2001);
    address userB = address(0x2002);
    address targetContract = address(0x3001);
    address otherContract = address(0x3002);
    bytes4 constant ALLOWED_SELECTOR = 0xa9059cbb; // transfer(address,uint256)
    bytes4 constant DISALLOWED_SELECTOR = 0x095ea7b3; // approve(address,uint256)

    function setUp() public {
        signer = vm.addr(SIGNER_PK);
        vm.warp(1_700_000_000);

        policy = new PharosSponsorPolicy(
            owner,
            300_000, // maxGasLimit
            3,       // rateLimitMaxCalls
            3600,    // rateLimitWindowSeconds (1 hour)
            false,   // voucherRequired
            signer   // voucherSigner
        );

        bytes4[] memory sels = new bytes4[](1);
        sels[0] = ALLOWED_SELECTOR;
        vm.prank(owner);
        policy.allowTargetWithSelectors(targetContract, sels);
    }

    function _baseCtx(address sender) internal view returns (PharosSponsorPolicy.PaymentContext memory) {
        return PharosSponsorPolicy.PaymentContext({
            sender: sender,
            target: targetContract,
            selector: ALLOWED_SELECTOR,
            gasLimit: 250_000,
            maxFeePerGas: 1_000_000_000,
            value: 0,
            nonce: 1,
            payerData: ""
        });
    }

    function test_AllowedCallPasses() public {
        bool ok = policy.willPay(_baseCtx(userA));
        require(ok, "Expected allowlisted call to pass");
    }

    function test_DisallowedTargetAndSelectorRejected() public {
        PharosSponsorPolicy.PaymentContext memory ctx = _baseCtx(userA);
        ctx.target = otherContract;
        require(!policy.willPay(ctx), "Disallowed target must be rejected");

        ctx.target = targetContract;
        ctx.selector = DISALLOWED_SELECTOR;
        require(!policy.willPay(ctx), "Disallowed selector must be rejected");
    }

    function test_GasCapBoundary() public {
        PharosSponsorPolicy.PaymentContext memory ctx = _baseCtx(userA);
        ctx.gasLimit = 300_000;
        require(policy.willPay(ctx), "Exact maxGasLimit must pass");

        ctx.gasLimit = 300_001;
        require(!policy.willPay(ctx), "Exceeding maxGasLimit by 1 gas must fail");

        ctx.gasLimit = 0;
        require(!policy.willPay(ctx), "Zero gasLimit must fail");
    }

    function test_RateLimitAndWindowReset() public {
        PharosSponsorPolicy.PaymentContext memory ctx = _baseCtx(userA);
        require(policy.willPay(ctx), "Call 1 should pass");
        require(policy.willPay(ctx), "Call 2 should pass");
        require(policy.willPay(ctx), "Call 3 should pass");
        require(!policy.willPay(ctx), "Call 4 in same window must be rejected");

        // Independent sender still has full quota
        require(policy.willPay(_baseCtx(userB)), "User B quota should be independent");

        // Advance past 3600s window
        vm.warp(block.timestamp + 3600);
        require(policy.willPay(ctx), "Call after window reset should pass");
    }

    function test_VoucherBoundaryAndReplayProtection() public {
        vm.prank(owner);
        policy.setVoucherConfig(true, signer);

        PharosSponsorPolicy.PaymentContext memory ctx = _baseCtx(userA);
        require(!policy.willPay(ctx), "Missing payerData must fail when voucherRequired=true");

        uint256 validUntil = block.timestamp + 600;
        bytes32 digest = policy.voucherDigest(
            ctx.sender,
            ctx.target,
            ctx.selector,
            ctx.gasLimit,
            ctx.nonce,
            validUntil
        );
        bytes32 ethSigned = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_PK, ethSigned);
        ctx.payerData = abi.encode(validUntil, abi.encodePacked(r, s, v));

        require(policy.willPay(ctx), "Valid voucher must pass");
        require(!policy.willPay(ctx), "Replayed voucher must be rejected");
    }
}
