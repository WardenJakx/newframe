import { randomBytes } from 'node:crypto'

import { FLASH_ANVIL_EURC_ADDRESS, FLASH_USDC_ADDRESS } from '@newframe/flash/constants'
import { sealPhoneExport, type PhoneExport } from '@newframe/schema/phoneExport'
import { UR, UREncoder } from '@ngraveio/bc-ur'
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
export const password = randomBytes(18).toString('base64url')

export const exportPayload: PhoneExport = {
  version: 1,
  accounts: [
    { type: 'hot', address: main.address, name: 'Main', privateKey: main.privateKey },
    { type: 'hot', address: savings.address, name: 'Savings', privateKey: savings.privateKey },
    { type: 'ledger', address: wallet(12).address, name: 'Ledger' },
    { type: 'safe', address: wallet(13).address, name: 'Team Safe' },
    { type: 'watch', address: wallet(14).address, name: 'Watched' }
  ],
  addressBook: Object.fromEntries(
    Object.entries(people).map(([name, person]) => [person.address.toLowerCase(), name])
  )
}

/** The desktop's Move to phone code, built as the desktop builds it: sealed, gzipped, 200-byte fountain frames. */
export async function exportFrames(secret = password) {
  const sealed = await sealPhoneExport(exportPayload, secret)
  const encoder = new UREncoder(new UR(Buffer.from(sealed), 'bytes'), 200)
  return Array.from({ length: encoder.fragmentsLength * 2 }, () => encoder.nextPart())
}

const erc20 = [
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

/** Mobile harness only, after the shared seed: the payer gets dollars and ether; desktop accounts never hold these. */
export async function fundPayer(rpcUrl: string) {
  const provider = anvil(rpcUrl)
  const usdc = new Contract(FLASH_USDC_ADDRESS, erc20, new Wallet(minter, provider))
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
