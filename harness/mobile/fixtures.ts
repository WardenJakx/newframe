import { readFile } from 'node:fs/promises'
import path from 'node:path'

import {
  FLASH_ANVIL_CBBTC_ADDRESS,
  FLASH_ANVIL_EURC_ADDRESS,
  FLASH_ANVIL_PAXG_ADDRESS,
  FLASH_ANVIL_SETTLEMENT_ADDRESS,
  FLASH_USDC_ADDRESS,
  FLASH_WETH_ADDRESS
} from '@newframe/flash/constants'
import {
  Contract,
  HDNodeWallet,
  JsonRpcProvider,
  NonceManager,
  Wallet,
  parseUnits,
  toQuantity,
  type ContractTransactionResponse
} from 'ethers'

import { withInstantMining } from '../newframe/services/anvil.ts'

const mnemonic = 'test test test test test test test test test test test junk'
export const wallet = (index: number) =>
  HDNodeWallet.fromPhrase(mnemonic, undefined, `m/44'/60'/0'/0/${index}`)
// The deployer, which also mints the mock tokens.
const minter = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'

/**
 * The accounts with keys the desktop moves to the phone (Main pays; Savings receives; Spending holds only ether, no
 * stablecoin), the watched address, and the people in the desktop's address book. None are desktop harness accounts.
 */
export const main = wallet(10)
export const savings = wallet(11)
export const spending = wallet(15)
export const accounts = { Main: main, Savings: savings, Spending: spending }
export const watched = wallet(14)
export const people = {
  Maya: wallet(20),
  Theo: wallet(21),
  Priya: wallet(22),
  Sam: wallet(23),
  Lena: wallet(24),
  'Corner Coffee': wallet(25)
}
export const stranger = wallet(30)
export const unknownShop = wallet(31)

const erc20 = [
  'function approve(address spender, uint256 amount) returns (bool)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function mint(address to, uint256 amount)',
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)'
]

async function mined(call: Promise<unknown>) {
  await ((await call) as ContractTransactionResponse).wait(1)
}

export function anvil(rpcUrl: string) {
  return new JsonRpcProvider(rpcUrl, 31337, { staticNetwork: true, pollingInterval: 250 })
}

export async function tokenBalance(rpcUrl: string, token: string, owner: string) {
  return (await new Contract(token, erc20, anvil(rpcUrl)).getFunction('balanceOf')(owner)) as bigint
}

const paymentTokens = [
  { contract: 'MockEURC', address: FLASH_ANVIL_EURC_ADDRESS, liquidity: parseUnits('1000000', 6) },
  { contract: 'MockCbBTC', address: FLASH_ANVIL_CBBTC_ADDRESS, liquidity: parseUnits('100', 8) },
  { contract: 'MockPAXG', address: FLASH_ANVIL_PAXG_ADDRESS, liquidity: parseUnits('1000', 18) }
]

/**
 * Mobile harness only, after the shared seed (which stays exactly as the desktop harness has it): the phone's euro,
 * bitcoin and gold with the settlement's liquidity, a payer with dollars and ether, savings with some of each, and an
 * account with ether alone.
 */
export async function fundPayer(rpcUrl: string, contractsDir: string) {
  const provider = anvil(rpcUrl)
  // Its own count of nonces: back-to-back sends would otherwise read the same cached one.
  const deployer = new NonceManager(new Wallet(minter, provider))
  await withInstantMining(provider, async () => {
    for (const token of paymentTokens) {
      const artifact = JSON.parse(
        await readFile(
          path.join(contractsDir, 'out', 'MockPaymentTokens.sol', `${token.contract}.json`),
          'utf8'
        )
      ) as { deployedBytecode: { object: string } }
      await provider.send('anvil_setCode', [token.address, artifact.deployedBytecode.object])
      await mined(
        new Contract(token.address, erc20, deployer).getFunction('mint')(
          FLASH_ANVIL_SETTLEMENT_ADDRESS,
          token.liquidity
        )
      )
    }
    const usdc = new Contract(FLASH_USDC_ADDRESS, erc20, deployer)
    for (const address of [main.address, people.Maya.address]) {
      await provider.send('anvil_setBalance', [address, toQuantity(parseUnits('10', 18))])
    }
    await provider.send('anvil_setBalance', [savings.address, toQuantity(parseUnits('1', 18))])
    await provider.send('anvil_setBalance', [spending.address, toQuantity(parseUnits('2', 18))])
    await mined(usdc.getFunction('mint')(main.address, parseUnits('1962.10', 6)))
    await mined(usdc.getFunction('mint')(savings.address, parseUnits('500', 6)))
    await mined(usdc.getFunction('mint')(people.Maya.address, parseUnits('100', 6)))
  })
}

/** Another account pays the phone's payer, as a received payment. */
export async function payMain(rpcUrl: string, from: HDNodeWallet, amount: string) {
  const usdc = new Contract(FLASH_USDC_ADDRESS, erc20, from.connect(anvil(rpcUrl)))
  await mined(usdc.getFunction('transfer')(main.address, parseUnits(amount, 6)))
}

export const EURC = FLASH_ANVIL_EURC_ADDRESS
export const USDC = FLASH_USDC_ADDRESS

export const WETH = FLASH_WETH_ADDRESS

/** The payer's own approval of the settlement, so a stage can start from "first use already done". */
export async function approveSettlement(rpcUrl: string, token: string) {
  const contract = new Contract(token, erc20, main.connect(anvil(rpcUrl)))
  await mined(contract.getFunction('approve')(FLASH_ANVIL_SETTLEMENT_ADDRESS, 2n ** 256n - 1n))
}

export async function allowance(rpcUrl: string, token: string) {
  return (await new Contract(token, erc20, anvil(rpcUrl)).getFunction('allowance')(
    main.address,
    FLASH_ANVIL_SETTLEMENT_ADDRESS
  )) as bigint
}

export async function payerState(rpcUrl: string) {
  const provider = anvil(rpcUrl)
  return {
    ether: await provider.getBalance(main.address),
    nonce: await provider.getTransactionCount(main.address)
  }
}
