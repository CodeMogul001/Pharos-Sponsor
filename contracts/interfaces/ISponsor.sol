// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.24;

// Copied from code-tsao/pharos-sponsored-tx-challenge-starter-kit (Apache-2.0),
// tracks/01-policy-contract/contracts/ISponsor.sol, trimmed to what this repo uses.

/// @notice Pharos Atlantic native sponsorship interface. `willPay` selector: 0x1e0cf379.
interface ISponsor {
    struct Call {
        address to;
        uint256 value;
        bytes data;
    }

    struct PaymentContext {
        uint256 chainId;
        address sender;
        uint64 nonce;
        uint64 gasLimit;
        uint256 maxFeePerGas;
        uint256 effectivePriorityFeePerGas;
        Call[] calls;
        bytes payerData;
    }

    function willPay(PaymentContext calldata ctx) external returns (bool);
}

interface ISponsorRegistry {
    function lockFor(address sponsor) external payable;
    function lockedBalanceOf(address sponsor) external view returns (uint256);
    function setMaxGasPrice(uint256 maxGasPrice) external;
    function maxGasPriceOf(address sponsor) external view returns (uint256);
    /// @dev `amount` must equal the full locked balance.
    function withdraw(uint256 amount) external;
    function claim() external;
}
