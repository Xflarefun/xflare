// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title LaunchToken
/// @notice A plain ERC20 with a fixed supply. The whole supply is minted to the launch contract once.
/// @dev There is no owner, no mint function and no transfer tax: transfers between wallets are free.
contract LaunchToken is ERC20 {
    constructor(string memory name_, string memory symbol_, address holder_, uint256 supply_)
        ERC20(name_, symbol_)
    {
        _mint(holder_, supply_);
    }
}
