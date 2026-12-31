// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {CurveMath} from "./libraries/CurveMath.sol";
import {Launch} from "./Launch.sol";

/// @title LaunchFactory
/// @notice Creates launches (one Launch contract + one fixed-supply ERC20 per token) and collects protocol fees.
contract LaunchFactory is Ownable {
    using SafeERC20 for IERC20;

    struct LaunchParams {
        string name;
        string symbol;
        string metadataURI;
        address pairAsset; // address(0) => native OKB
        uint256 raiseAmount; // 0 => default 60 OKB for native pairs
        uint16 totalTaxPpm; // 3000, 10000, 15000, 20000, 25000 or 30000
        uint16 buybackBps; // share of the creator fee used for buyback & burn (0..10000)
        uint16 antiSniperSeconds; // 0, 30, 60 or 120
        uint256 openingBuyTokens; // tokens the creator buys inside the launch tx, max 5% of supply
        address[] receivers; // creator fee receivers (1..5)
        uint16[] receiverBps; // shares, sum = 10000
    }

    uint256 public constant DEFAULT_OKB_RAISE = 60 ether;
    uint256 internal constant MIN_OKB_RAISE = 1 ether;
    uint256 internal constant MAX_RAISE = 1e30;
    uint256 internal constant MAX_RECEIVERS = 5;
    uint256 internal constant MAX_METADATA_LENGTH = 100_000;

    address public treasury;
    uint256 public launchCount;
    address[] public launches;
    mapping(address => address) public launchOf; // token => launch
    mapping(address => bool) public isLaunch; // true for both the Launch contract and its token

    event LaunchCreated(
        address indexed launch,
        address indexed token,
        address indexed creator,
        string name,
        string symbol,
        string metadataURI,
        uint256 raiseAmount,
        uint256 openingBuyQuote,
        uint256 launchTime
    );
    event TreasuryUpdated(address indexed oldTreasury, address indexed newTreasury);

    error BadName();
    error BadSymbol();
    error BadMetadata();
    error BadTax();
    error BadAntiSniper();
    error BadBuyback();
    error BadOpeningBuy();
    error BadReceivers();
    error BadRaise();
    error BadPair();
    error BadValue();
    error RefundFailed();
    error TreasuryZero();

    constructor(address treasury_) Ownable(msg.sender) {
        if (treasury_ == address(0)) revert TreasuryZero();
        treasury = treasury_;
    }

    function setTreasury(address newTreasury) external onlyOwner {
        if (newTreasury == address(0)) revert TreasuryZero();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    /// @notice Create a new launch. For native OKB pairs with an opening buy, send the quoted opening buy cost
    ///         (any excess is refunded) as msg.value. For ERC20 pairs approve this factory for the opening buy first.
    function createLaunch(LaunchParams calldata p) external payable returns (address launchAddr, address tokenAddr) {
        _validate(p);

        uint256 raiseAmount = p.raiseAmount;
        if (p.pairAsset == address(0)) {
            if (raiseAmount == 0) raiseAmount = DEFAULT_OKB_RAISE;
            if (raiseAmount < MIN_OKB_RAISE) revert BadRaise();
        } else {
            if (p.pairAsset.code.length == 0) revert BadPair();
            if (raiseAmount == 0) revert BadRaise();
        }
        if (raiseAmount > MAX_RAISE) revert BadRaise();

        bytes32 salt = keccak256(abi.encode(msg.sender, launchCount, block.chainid));
        Launch launch = new Launch{salt: salt}(_buildInit(p, raiseAmount, salt));
        launchAddr = address(launch);
        tokenAddr = address(launch.token());

        unchecked {
            launchCount += 1;
        }
        launches.push(launchAddr);
        launchOf[tokenAddr] = launchAddr;
        isLaunch[launchAddr] = true;
        isLaunch[tokenAddr] = true;

        uint256 openingBuyQuote = _executeOpeningBuy(launch, p, launchAddr);

        emit LaunchCreated(
            launchAddr,
            tokenAddr,
            msg.sender,
            p.name,
            p.symbol,
            p.metadataURI,
            raiseAmount,
            openingBuyQuote,
            block.timestamp
        );
    }

    function _buildInit(LaunchParams calldata p, uint256 raiseAmount, bytes32 salt)
        internal
        view
        returns (Launch.Init memory init)
    {
        init.creator = msg.sender;
        init.pairAsset = p.pairAsset;
        init.raiseAmount = raiseAmount;
        init.totalTaxPpm = p.totalTaxPpm;
        init.creatorFeePpm = CurveMath.creatorFeePpm(p.totalTaxPpm);
        init.buybackBps = p.buybackBps;
        init.antiSniperSeconds = p.antiSniperSeconds;
        init.receivers = p.receivers;
        init.receiverBps = p.receiverBps;
        init.metadataURI = p.metadataURI;
        init.name = p.name;
        init.symbol = p.symbol;
        init.tokenSalt = keccak256(abi.encode(salt, "LaunchToken"));
    }

    function _executeOpeningBuy(Launch launch, LaunchParams calldata p, address launchAddr)
        internal
        returns (uint256 openingBuyQuote)
    {
        if (p.openingBuyTokens == 0) {
            if (msg.value != 0) revert BadValue();
            return 0;
        }
        openingBuyQuote = launch.quoteOpeningBuy(p.openingBuyTokens);
        if (p.pairAsset == address(0)) {
            if (msg.value < openingBuyQuote) revert BadValue();
            launch.openingBuy{value: openingBuyQuote}(p.openingBuyTokens, openingBuyQuote);
            uint256 refund = msg.value - openingBuyQuote;
            if (refund > 0) {
                (bool ok,) = payable(msg.sender).call{value: refund}("");
                if (!ok) revert RefundFailed();
            }
        } else {
            if (msg.value != 0) revert BadValue();
            IERC20(p.pairAsset).safeTransferFrom(msg.sender, launchAddr, openingBuyQuote);
            launch.openingBuy(p.openingBuyTokens, openingBuyQuote);
        }
    }

    function _validate(LaunchParams calldata p) internal pure {
        uint256 nameLen = bytes(p.name).length;
        uint256 symbolLen = bytes(p.symbol).length;
        if (nameLen == 0 || nameLen > 64) revert BadName();
        if (symbolLen == 0 || symbolLen > 16) revert BadSymbol();
        if (bytes(p.metadataURI).length > MAX_METADATA_LENGTH) revert BadMetadata();
        if (!CurveMath.isValidTax(p.totalTaxPpm)) revert BadTax();
        if (!CurveMath.isValidAntiSniper(p.antiSniperSeconds)) revert BadAntiSniper();
        if (p.buybackBps > CurveMath.BPS) revert BadBuyback();
        if (p.openingBuyTokens > CurveMath.MAX_OPENING_BUY) revert BadOpeningBuy();
        if (p.receivers.length == 0 || p.receivers.length > MAX_RECEIVERS) revert BadReceivers();
        if (p.receivers.length != p.receiverBps.length) revert BadReceivers();

        uint256 sum;
        for (uint256 i; i < p.receivers.length; ++i) {
            if (p.receivers[i] == address(0)) revert BadReceivers();
            sum += p.receiverBps[i];
        }
        if (sum != CurveMath.BPS) revert BadReceivers();
    }
}
