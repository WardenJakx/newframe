// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// Mintable ERC-20 like MockUSDC, for the phone harness's euro, bitcoin and gold on Anvil.
abstract contract MockToken {
    uint256 public totalSupply;

    mapping(address account => uint256 balance) public balanceOf;
    mapping(address owner => mapping(address spender => uint256 amount)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    function name() external pure virtual returns (string memory);

    function symbol() external pure virtual returns (string memory);

    function decimals() external pure virtual returns (uint8);

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 currentAllowance = allowance[from][msg.sender];
        require(currentAllowance >= amount, "MockToken: insufficient allowance");

        if (currentAllowance != type(uint256).max) {
            allowance[from][msg.sender] = currentAllowance - amount;
            emit Approval(from, msg.sender, allowance[from][msg.sender]);
        }

        _transfer(from, to, amount);
        return true;
    }

    function mint(address to, uint256 amount) external {
        require(to != address(0), "MockToken: mint to zero");

        totalSupply += amount;
        balanceOf[to] += amount;

        emit Transfer(address(0), to, amount);
    }

    function _transfer(address from, address to, uint256 amount) private {
        require(to != address(0), "MockToken: transfer to zero");
        require(balanceOf[from] >= amount, "MockToken: insufficient balance");

        balanceOf[from] -= amount;
        balanceOf[to] += amount;

        emit Transfer(from, to, amount);
    }
}

contract MockEURC is MockToken {
    function name() external pure override returns (string memory) {
        return "Mock Euro Coin";
    }

    function symbol() external pure override returns (string memory) {
        return "EURC";
    }

    function decimals() external pure override returns (uint8) {
        return 6;
    }
}

contract MockCbBTC is MockToken {
    function name() external pure override returns (string memory) {
        return "Mock Coinbase Wrapped BTC";
    }

    function symbol() external pure override returns (string memory) {
        return "cbBTC";
    }

    function decimals() external pure override returns (uint8) {
        return 8;
    }
}

contract MockPAXG is MockToken {
    function name() external pure override returns (string memory) {
        return "Mock Paxos Gold";
    }

    function symbol() external pure override returns (string memory) {
        return "PAXG";
    }

    function decimals() external pure override returns (uint8) {
        return 18;
    }
}
