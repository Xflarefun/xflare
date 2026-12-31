// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

interface ILaunchFactoryLike {
    function treasury() external view returns (address);
}

interface ILaunchEvents {
    event Trade(
        address indexed trader,
        bool isBuy,
        uint256 tokenAmount,
        uint256 quoteAmount,
        uint256 fee,
        uint256 priceWad,
        bool migrated,
        uint256 progressBps,
        uint256 timestamp
    );
    event OpeningBuy(address indexed creator, uint256 tokenAmount, uint256 quoteAmount);
    event Migrated(uint256 quoteRaised, uint256 lpTokens, uint256 priceWad, uint256 timestamp);
    event Buyback(address indexed caller, uint256 quoteSpent, uint256 tokenAmount, bool inPool, uint256 timestamp);
    event CreatorFeesClaimed(address indexed receiver, uint256 amount);
    event ProtocolFeesClaimed(address indexed treasury, uint256 amount);
    event TermsSigned(address indexed creator, bytes32 termsHash);
}
