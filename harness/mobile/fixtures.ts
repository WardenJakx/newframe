import { randomBytes } from 'node:crypto'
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
import { phoneExportFrames, sealPhoneExport, type PhoneExport } from '@newframe/schema/phoneExport'
import { lockedVault } from '@newframe/schema/test-support/phoneExport'
import {
  Contract,
  HDNodeWallet,
  JsonRpcProvider,
  Wallet,
  parseUnits,
  toQuantity,
  type ContractTransactionResponse
} from 'ethers'

const mnemonic = 'test test test test test test test test test test test junk'
const wallet = (index: number) => HDNodeWallet.fromPhrase(mnemonic, undefined, `m/44'/60'/0'/0/${index}`)
// The deployer, which also mints the mock tokens.
const minter = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'

/** The payer the phone imports, and the people in its address book. None are desktop harness accounts. */
export const main = wallet(10)
export const savings = wallet(11)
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
// Starts with a letter: a password beginning with "-" is read by agent-device's command line as a flag.
export const password = `p${randomBytes(18).toString('base64url')}`

const airgapRoot = HDNodeWallet.fromPhrase(mnemonic, undefined, 'm')
const airgapAccount = airgapRoot.derivePath("44'/60'/1'")

export const exportPayload: PhoneExport = {
  version: 1,
  accounts: [
    { type: 'hot', address: main.address, name: 'Main', privateKey: main.privateKey },
    { type: 'hot', address: savings.address, name: 'Savings', privateKey: savings.privateKey },
    {
      type: 'airgap',
      address: airgapAccount.deriveChild(0).deriveChild(0).address,
      name: 'AirGap vault',
      publicKey: airgapAccount.publicKey.slice(2),
      chainCode: airgapAccount.chainCode.slice(2),
      originPath: "m/44'/60'/1'",
      sourceFingerprint: airgapRoot.fingerprint.slice(2)
    },
    { type: 'ledger', address: wallet(12).address, name: 'Ledger' },
    { type: 'safe', address: wallet(13).address, name: 'Team Safe' },
    { type: 'watch', address: wallet(14).address, name: 'Watched' }
  ],
  addressBook: Object.fromEntries(
    Object.entries(people).map(([name, person]) => [person.address.toLowerCase(), name])
  )
}

/**
 * The desktop's Move to phone code, built as the desktop builds it: sealed with a vault key locked under the password,
 * gzipped, 200-byte fountain frames.
 */
export async function exportFrames(secret = password) {
  return phoneExportFrames(await sealPhoneExport(exportPayload, await lockedVault(secret)))
}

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
 * bitcoin and gold with the settlement's liquidity, and a payer with dollars and ether.
 */
export async function fundPayer(rpcUrl: string, contractsDir: string) {
  const provider = anvil(rpcUrl)
  const deployer = new Wallet(minter, provider)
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
  await mined(usdc.getFunction('mint')(main.address, parseUnits('1962.10', 6)))
  await mined(usdc.getFunction('mint')(people.Maya.address, parseUnits('100', 6)))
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
