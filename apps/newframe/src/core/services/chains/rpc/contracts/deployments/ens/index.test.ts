import { expect, it } from 'bun:test'

import { Interface, ZeroHash } from 'ethers'

import ens from './index.ts'

// As deployed: https://etherscan.io/address/0x57f1887a8bf19b14fc0df6fd9b2acc9af147ea85 and
// https://etherscan.io/address/0x283af0b28c62c092c9727f1ee09c02ca627eb7f5
const contracts = new Interface([
  'function transferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
  'function safeTransferFrom(address from, address to, uint256 tokenId, bytes data)',
  'function approve(address to, uint256 tokenId)',
  'function register(string name, address owner, uint256 duration, bytes32 secret) payable',
  'function registerWithConfig(string name, address owner, uint256 duration, bytes32 secret, address resolver, address addr) payable',
  'function renew(string name, uint256 duration) payable'
])
const [registrar, controller] = ens
const [from, to] = [
  '0x1111111111111111111111111111111111111111',
  '0x2222222222222222222222222222222222222222'
]
const tokenId = 2n ** 255n + 1n
const moved = { id: 'ens:transfer', data: { name: '', from, to, tokenId: String(tokenId) } }
const registered = { id: 'ens:register', data: { address: to, name: 'foo.eth', duration: 31536000 } }

it.each([
  ['transferFrom(address,address,uint256)', registrar, [from, to, tokenId], moved],
  ['safeTransferFrom(address,address,uint256)', registrar, [from, to, tokenId], moved],
  ['safeTransferFrom(address,address,uint256,bytes)', registrar, [from, to, tokenId, '0x12'], moved],
  [
    'approve(address,uint256)',
    registrar,
    [to, tokenId],
    { id: 'ens:approve', data: { name: '', operator: to, tokenId: String(tokenId) } }
  ],
  ['register(string,address,uint256,bytes32)', controller, ['foo', to, 31536000, ZeroHash], registered],
  [
    'registerWithConfig(string,address,uint256,bytes32,address,address)',
    controller,
    ['foo', to, 31536000, ZeroHash, from, from],
    registered
  ],
  [
    'renew(string,uint256)',
    controller,
    ['foo', 1],
    { id: 'ens:renew', data: { name: 'foo.eth', duration: 1 } }
  ]
])('a call to %s names who and what it is about', (method, contract, values, action) => {
  const decoded: unknown = contract.decode(contracts.encodeFunctionData(method, values))
  expect(decoded).toEqual(action)
})
