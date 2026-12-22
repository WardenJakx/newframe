import { describe, expect, it } from 'bun:test'

import { openTransportReplayer, RecordStore } from '@ledgerhq/hw-transport-mocker'
import { recoverAddress, Transaction, TypedDataEncoder, verifyMessage } from 'ethers'

import { GasFeesSource, type TransactionData } from '../../../../../features/transactions/domain/index.ts'
import { Derivation } from '../../Signer/derive.ts'
import LedgerEthereumApp from './eth.ts'

/**
 * Exchanges recorded from a Ledger. The replayer refuses any command but the recorded one, so each test
 * proves the bytes sent to the device, and the signatures that came back prove which account signed what.
 */
const replay = async (...exchanges: Array<[command: string, answer: string]>) =>
  new LedgerEthereumApp(
    await openTransportReplayer(
      RecordStore.fromString(exchanges.map(([command, answer]) => `=> ${command}\n<= ${answer}`).join('\n'))
    )
  )
/** Restores the recovery byte, which our Ledger signer reports as 0 or 1. */
const recoverable = (signature: string) => {
  expect(signature).toMatch(/^0x[0-9a-f]{128}0[01]$/)
  return signature.slice(0, -2) + (Number(signature.slice(-1)) + 27).toString(16)
}

// Both are accounts of the device that made the recordings.
const legacyAccount = '0x46BdbA9C90Ea453426d0B8d4A7A8A99b8A9dAdE5'
const legacyPath = "44'/60'/0'/0"

describe('addresses', () => {
  it.each([
    [
      Derivation.legacy,
      'e00200010d038000002c8000003c80000000',
      '4104953d5604f014fc80e9dc6b53b2b21bac4a302aaa387edd03966feb9906f40f019a6ff8f0d28338d28edc3dd518414313e7a200281e98f371791da3814a02b3022846383432303066463835333344394266343739346445333130373465454339303733396635383332f2c0f99fea11ef57a110f8184b6139d7dc7f0a66091e6ad8cf02ebae74b6ce119000',
      0,
      legacyAccount
    ],
    [
      Derivation.standard,
      'e002000111048000002c8000003c8000000000000000',
      '4104859f899683f20dbf6140126aabadb61d3c14f6b4ab125a5f8017e3ed790ada06ccd136314c44f75869d35e769ef757aa98873277f452a15d5f379afda7501f372834364264624139433930456134353334323664304238643441374138413939623841396441644535507c01b73ae632f464ee3219fca2b0ed77c1e30610d4fa55a5d9a79b8a9e07e89000',
      5,
      '0xe001da2733a5dc2ce5191de0534282683f05f0b8'
    ]
  ])('are derived from what the device exports (%s)', async (derivation, command, answer, index, address) => {
    const addresses = await (await replay([command, answer])).deriveAddresses(derivation)
    expect(addresses).toHaveLength(100)
    expect(addresses[index].toLowerCase()).toBe(address.toLowerCase())
  })
})

describe('a signature', () => {
  it('of a message is over the text shown on the device, by the account at the path', async () => {
    const app = await replay(
      [
        'e002000111048000002c8000003c8000000000000000',
        '4104859f899683f20dbf6140126aabadb61d3c14f6b4ab125a5f8017e3ed790ada06ccd136314c44f75869d35e769ef757aa98873277f452a15d5f379afda7501f372834364264624139433930456134353334323664304238643441374138413939623841396441644535507c01b73ae632f464ee3219fca2b0ed77c1e30610d4fa55a5d9a79b8a9e07e89000'
      ],
      [
        'e008000026058000002c8000003c8000000000000000000000020000000d68656c6c6f2c204672616d6521',
        '1b5dfbee187e688cddacd854f3ed514c5a0a84ae972fe9ddeafb06436c92d7b1421ad9b725c7270d2c5b32ef824e0700ae354471a644d9cd06cb9f3422feba21319000'
      ]
    )
    const addresses = await app.deriveAddresses(Derivation.standard)
    const signature = await app.signMessage("44'/60'/0'/0/2", '0x68656c6c6f2c204672616d6521')
    expect(verifyMessage('hello, Frame!', recoverable(signature))).toBe(addresses[2])
  })

  const typed = {
    domain: {
      chainId: 4,
      name: 'Ether Mail',
      verifyingContract: '0xCcCCccccCCCCcCCCCCCcCcCccCcCCCcCcccccccC',
      version: '1'
    },
    message: {
      contents: 'Hello, Bob!',
      from: {
        name: 'Cow',
        wallets: ['0xCD2a3d9F938E13CD947Ec05AbC7FE734Df8DD826', '0xDeaDbeefdEAdbeefdEadbEEFdeadbeEFdEaDbeeF']
      },
      to: [
        {
          name: 'Bob',
          wallets: [
            '0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB',
            '0xB0BdaBea57B0BDABeA57b0bdABEA57b0BDabEa57',
            '0xB0B0b0b0b0b0B000000000000000000000000000'
          ]
        }
      ]
    },
    primaryType: 'Mail',
    types: {
      EIP712Domain: [
        { name: 'name', type: 'string' },
        { name: 'version', type: 'string' },
        { name: 'chainId', type: 'uint256' },
        { name: 'verifyingContract', type: 'address' }
      ],
      Mail: [
        { name: 'from', type: 'Person' },
        { name: 'to', type: 'Person[]' },
        { name: 'contents', type: 'string' }
      ],
      Person: [
        { name: 'name', type: 'string' },
        { name: 'wallets', type: 'address[]' }
      ]
    }
  }
  const typedCommand =
    'e00c000051048000002c8000003c80000000000000003173a9c41e96ee138ed70f662fc9412ce2542bd7135229c5ca739a62faff853beb4221181ff3f1a83ea7313993ca9218496e424604ba9492bb4052c03d5c3df8'

  it('of typed data is over the hashes of its domain and its message', async () => {
    const { Mail, Person } = typed.types
    const hashes = [
      TypedDataEncoder.hashDomain(typed.domain),
      TypedDataEncoder.from({ Mail, Person }).hash(typed.message)
    ]
    expect(typedCommand.endsWith(hashes.map((hash) => hash.slice(2)).join(''))).toBe(true)
    const app = await replay([
      typedCommand,
      '1bee800a5a7e4e1668a8ebab2a5bce4c96424e0f80b7ba08fc48e063393196e0851c0f9dab8909655368974e8aec6dba5c15772d575189e31b894fb7f8286c63b99000'
    ])
    const signature = await app.signTypedData(legacyPath, typed)
    const digest = TypedDataEncoder.hash(typed.domain, { Mail, Person }, typed.message)
    expect(recoverAddress(digest, recoverable(signature))).toBe(legacyAccount)
  })

  const transaction = {
    from: legacyAccount,
    to: '0x2f318c334780961fb129d2a6c30d0763d9a5c970',
    value: '0x5af3107a4000',
    data: '0x',
    gasLimit: '0x5208',
    chainId: '0x4',
    gasFeesSource: GasFeesSource.Dapp
  }
  const feeMarket: TransactionData = {
    ...transaction,
    type: '0x2',
    nonce: '0x6',
    maxPriorityFeePerGas: '0x3b9aca00',
    maxFeePerGas: '0x3b9aca0b'
  }
  const feeMarketCommand =
    'e004000040048000002c8000003c800000000000000002ed0406843b9aca00843b9aca0b825208942f318c334780961fb129d2a6c30d0763d9a5c970865af3107a400080c0'

  it.each<[string, TransactionData, string, string]>([
    [
      'legacy',
      { ...transaction, type: '0x0', nonce: '0x5', gasPrice: '0x1dcd65000' },
      'e00400003c048000002c8000003c8000000000000000ea058501dcd65000825208942f318c334780961fb129d2a6c30d0763d9a5c970865af3107a400080048080',
      '2b87cdd3a45082a1d86c4dab5a1944360a69543dba2acacea01f19133a7ddef11578365690e4bdcf1bb58242bb673d53f94d525bee4217b0f191048eaca8cade739000'
    ],
    [
      'EIP-1559',
      feeMarket,
      feeMarketCommand,
      '01ebefc9f798b04e3952310d6b82c48fda245df9edef77507d06025cdc5af4efa1570784cbcf84a0f03cac7771fbfeee4f4759034baf42ca735065554afa600ee39000'
    ]
  ])(
    'of a %s transaction makes it one from the account, with every field kept',
    async (_kind, raw, command, answer) => {
      const signed = Transaction.from(
        await (await replay([command, answer])).signTransaction(legacyPath, raw)
      )
      expect(signed.from).toBe(legacyAccount)
      expect(signed.to?.toLowerCase()).toBe(transaction.to)
      expect(signed).toMatchObject({
        type: Number(raw.type),
        nonce: Number(raw.nonce),
        value: BigInt(raw.value!),
        gasLimit: BigInt(raw.gasLimit!),
        chainId: 4n,
        data: '0x'
      })
    }
  )

  it('is not made up when the human refuses on the device', async () => {
    const refusal = '6985'
    await expect(
      (await replay([typedCommand, refusal])).signTypedData(legacyPath, typed)
    ).rejects.toMatchObject({
      statusCode: 0x6985
    })
    await expect(
      (await replay([feeMarketCommand, refusal])).signTransaction(legacyPath, feeMarket)
    ).rejects.toMatchObject({ statusCode: 0x6985 })
  })
})
