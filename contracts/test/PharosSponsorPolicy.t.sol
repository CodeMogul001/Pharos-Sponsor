// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PharosSponsorPolicy} from "../PharosSponsorPolicy.sol";
import {ISponsor} from "../interfaces/ISponsor.sol";

interface Vm {
    function prank(address msgSender) external;
    function deal(address who, uint256 amount) external;
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256 privateKey) external returns (address);
}

contract MockRegistry {
    mapping(address => uint256) public lockedBalanceOf;
    mapping(address => uint256) public maxGasPriceOf;
    mapping(address => uint256) public exiting;

    function lockFor(address s) external payable {
        lockedBalanceOf[s] += msg.value;
    }

    function setMaxGasPrice(uint256 p) external {
        maxGasPriceOf[msg.sender] = p;
    }

    function withdraw(uint256 a) external {
        lockedBalanceOf[msg.sender] -= a;
        exiting[msg.sender] += a;
    }

    function claim() external {
        uint256 a = exiting[msg.sender];
        exiting[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: a}("");
        require(ok);
    }
}

/// @notice Run with `forge test`.
contract PharosSponsorPolicyTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    PharosSponsorPolicy policy;
    MockRegistry registry;

    uint256 constant SIGNER_PK = 0xA11CE;
    address signer;
    address a = address(0x2001);
    address b = address(0x2002);
    address c = address(0x2003);
    address target = address(0x3001);
    bytes4 constant RUN = bytes4(keccak256("run(uint256)"));

    uint64 constant GAS_CAP = 300_000;
    uint128 constant FEE_CAP = 10 gwei;
    // Room for exactly two calls at 200k gas and 1 gwei.
    uint128 constant BUDGET = 400_000 gwei;

    function setUp() public {
        signer = vm.addr(SIGNER_PK);
        registry = new MockRegistry();
        policy = new PharosSponsorPolicy(address(registry), address(this), GAS_CAP, FEE_CAP, 5, 0);
        bytes4[] memory sels = new bytes4[](1);
        sels[0] = RUN;
        policy.allowTargetWithSelectors(target, sels);
        policy.setBudget(a, BUDGET);
        policy.setBudget(b, BUDGET);
    }

    receive() external payable {}

    function _ctx(address sender) internal view returns (ISponsor.PaymentContext memory ctx) {
        ISponsor.Call[] memory calls = new ISponsor.Call[](1);
        calls[0] = ISponsor.Call(target, 0, abi.encodeWithSelector(RUN, uint256(1)));
        ctx = ISponsor.PaymentContext(block.chainid, sender, 1, 200_000, 1 gwei, 0, calls, "");
    }

    function _send(ISponsor.PaymentContext memory ctx) internal returns (bool) {
        vm.prank(ctx.sender);
        return policy.willPay(ctx);
    }

    function _expect(ISponsor.PaymentContext memory ctx, uint8 code) internal {
        (bool ok, uint8 got) = policy.previewWillPay(ctx);
        require(got == code && ok == (code == 0), "wrong reason code");
        require(_send(ctx) == (code == 0), "preview and willPay disagree");
    }

    function _spent(address who) internal view returns (uint256 spent) {
        (, spent,) = policy.getSenderQuota(who);
    }

    function test_SelectorMatchesPharos() public pure {
        require(ISponsor.willPay.selector == bytes4(0x1e0cf379), "willPay selector");
    }

    function test_AllowedCallReservesGasTimesFee() public {
        require(_send(_ctx(a)), "should sponsor");
        require(_spent(a) == 200_000 gwei, "reservation");
    }

    function test_AccountWithoutBudgetIsRefused() public {
        _expect(_ctx(c), 15);
    }

    function test_SpoofedSenderCannotTouchVictimQuota() public {
        ISponsor.PaymentContext memory ctx = _ctx(a);
        ctx.payerData = abi.encode(a);
        vm.prank(c);
        require(!policy.willPay(ctx), "spoof must be refused");
        require(_spent(a) == 0, "victim charged");
    }

    function test_CallIsolation() public {
        ISponsor.PaymentContext memory ctx = _ctx(a);
        ctx.calls[0].to = address(0x3002);
        _expect(ctx, 2);

        ctx = _ctx(a);
        ctx.calls[0].data = hex"deadbeef";
        _expect(ctx, 3);

        ctx = _ctx(a);
        ctx.calls[0].data = hex"c0";
        _expect(ctx, 3);

        ctx = _ctx(a);
        ctx.calls[0].value = 1;
        _expect(ctx, 13);

        ctx = _ctx(a);
        ctx.calls = new ISponsor.Call[](0);
        _expect(ctx, 12);

        ctx = _ctx(a);
        ctx.chainId += 1;
        _expect(ctx, 11);

        require(_spent(a) == 0, "refusals must not spend");
    }

    function test_GasAndFeeBoundaries() public {
        policy.setBudget(a, type(uint128).max);
        ISponsor.PaymentContext memory ctx = _ctx(a);
        ctx.gasLimit = GAS_CAP + 1;
        _expect(ctx, 4);
        ctx.gasLimit = 0;
        _expect(ctx, 4);
        ctx.gasLimit = GAS_CAP;
        ctx.maxFeePerGas = uint256(FEE_CAP) + 1;
        _expect(ctx, 14);
        ctx.maxFeePerGas = type(uint256).max;
        _expect(ctx, 14);
        ctx.maxFeePerGas = FEE_CAP;
        _expect(ctx, 0);
    }

    function test_BudgetIsPerSenderAndResetsByPeriod() public {
        require(_send(_ctx(a)) && _send(_ctx(a)), "two calls fit");
        _expect(_ctx(a), 15);
        require(_send(_ctx(b)), "B unaffected");
        policy.newPeriod();
        require(_spent(a) == 0 && _send(_ctx(a)), "period reset");
    }

    function test_CallCountQuota() public {
        policy.setBudget(a, type(uint128).max);
        for (uint256 i = 0; i < 5; i++) {
            require(_send(_ctx(a)), "within quota");
        }
        _expect(_ctx(a), 5);
    }

    function test_PauseAndRevokedAccount() public {
        policy.setPaused(true);
        _expect(_ctx(a), 1);
        policy.setPaused(false);
        policy.setBudget(a, 0);
        _expect(_ctx(a), 15);
    }

    function _voucher(ISponsor.PaymentContext memory ctx, uint256 pk, uint64 through) internal returns (bytes memory) {
        bytes32 digest = policy.voucherDigest(ctx, through);
        (uint8 v, bytes32 r, bytes32 s) =
            vm.sign(pk, keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest)));
        return abi.encode(through, abi.encodePacked(r, s, v));
    }

    function test_Voucher() public {
        policy.setVoucherConfig(true, signer);
        ISponsor.PaymentContext memory ctx = _ctx(a);
        _expect(ctx, 6);
        ctx.payerData = new bytes(192);
        _expect(ctx, 6);

        ctx.payerData = _voucher(ctx, 0xBAD, 1);
        _expect(ctx, 8);

        ctx.payerData = _voucher(ctx, SIGNER_PK, 1);
        ctx.calls[0].data = abi.encodeWithSelector(RUN, uint256(2));
        _expect(ctx, 8); // voucher is bound to the exact calldata

        ctx = _ctx(a);
        ctx.payerData = _voucher(ctx, SIGNER_PK, 1);
        _expect(ctx, 0);
        _expect(ctx, 9); // replay

        policy.newPeriod();
        _expect(ctx, 7); // expired
    }

    function test_VaultLifecycle() public {
        policy.setVaultMaxGasPrice(1 gwei);
        vm.deal(address(this), 1 ether);
        policy.fundAndLock{value: 1 ether}();
        require(policy.lockedBalance() == 1 ether, "locked");
        require(registry.maxGasPriceOf(address(policy)) == 1 gwei, "cap");
        policy.requestVaultExit();
        policy.claimVaultExit();
        require(address(this).balance == 1 ether, "returned to owner");
    }

    function test_OnlyOwner() public {
        vm.prank(c);
        try policy.setBudget(c, 1 ether) {
            revert("stranger set a budget");
        } catch {}
    }
}
