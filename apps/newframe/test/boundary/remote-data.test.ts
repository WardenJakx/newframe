import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { AbiCoder } from 'ethers'

import { BUILT_IN_CHAINS } from '../../src/features/chains/domain/chain/catalog.ts'
import type { TokenImage } from '../../src/features/tokens/domain/state/token.ts'
import { startCore } from '../core/index.ts'
import { createVirtualNode } from '../core/node.ts'

const core = await startCore()
afterAll(() => core.stop())
await core.tray.until(({ chains }) => chains.ethereum[1].connection.primary.connected)

describe('a picture', () => {
  // A public address, so no name has to be looked up.
  const host = 'https://203.0.113.7'
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const image =
    (body: BodyInit = png, init: ResponseInit = {}) =>
    () =>
      new Response(body, { headers: { 'content-type': 'image/png' }, ...init })
  const redirect = (location: string) => () => new Response(null, { status: 302, headers: { location } })
  const large = Buffer.concat([png, Buffer.alloc(8 * 2 ** 20)])
  const unannounced = () => new Response(new Blob([large]).stream())

  const requested: string[] = []
  const answers = new Map<string, () => Response | Promise<Response>>()
  const nearby = [
    '127.0.0.1',
    '10.0.0.1',
    '169.254.169.254',
    '192.168.0.1',
    '[::1]',
    '[fd00::1]',
    'localhost'
  ]
  for (const name of ['203.0.113.7', '[::ffff:7f00:1]', ...nearby]) {
    core.desktop.serve(name, ({ url }) => {
      requested.push(url)
      return answers.get(url)?.() ?? new Response(png)
    })
  }

  let tokens = 0
  /** Shows a token with this picture in a tray, which is what makes Newframe fetch it. */
  const show = async (logoURI: string) => {
    const address = `0xa${String(++tokens).padStart(39, '0')}`
    await core.tray.command({
      type: 'token.add',
      operationId: address,
      token: { address, chainId: 1, decimals: 18, name: 'Token', symbol: 'TKN', logoURI }
    })
    await core.tray.command({ type: 'token.image-hydrate', tokenId: `1:${address}` })
    return () => core.tray.state().tokens.byId[`1:${address}`]?.image
  }
  /**
   * Newframe fetches two pictures at a time, in order. Once two honest ones are both being fetched,
   * nothing before them is still under way.
   */
  const settle = async () => {
    const both = Promise.withResolvers<void>()
    let arrived = 0
    const honest = async () => {
      if (++arrived === 2) {
        both.resolve()
      }
      await both.promise
      return new Response(png)
    }
    const urls = ['a', 'b'].map((name) => `${host}/honest-${name}-${tokens}`)
    urls.forEach((url) => answers.set(url, honest))
    const pictures = [await show(urls[0]), await show(urls[1])]
    await core.tray.until(() => pictures.every((picture) => picture()))
  }

  /** Shows a token for each picture and gives what Newframe stored of each. */
  const stored = async (pictures: [url: string, answer?: () => Response][]) => {
    const kept: (() => TokenImage | undefined)[] = []
    for (const [url, answer] of pictures) {
      if (answer) {
        answers.set(url, answer)
      }
      kept.push(await show(url))
    }
    await settle()
    return kept.map((picture) => picture())
  }

  it('is stored as the kind of picture its bytes are, whatever the source calls it', async () => {
    const [called, moved] = await stored([
      [`${host}/called`, image(png, { headers: { 'content-type': 'text/html' } })],
      [`${host}/moved`, redirect('/honest')]
    ])
    expect(called).toMatchObject({ mimeType: 'image/png', base64: png.toString('base64') })
    expect(moved).toMatchObject({ mimeType: 'image/png', base64: png.toString('base64') })
  })

  it('is not stored when it is something else, too large, an error or a chase', async () => {
    const refused = await stored([
      [`${host}/page`, image('<html><script>')],
      [`${host}/error`, image(png, { status: 404 })],
      [`${host}/large`, image(large)],
      [`${host}/larger-than-it-says`, unannounced],
      [`${host}/chase`, redirect('/chase')]
    ])
    expect(refused).toEqual(refused.map(() => undefined))
  })

  it('is never fetched without encryption or from a private address, even when the source sends us there', async () => {
    requested.length = 0
    const places = [
      ...nearby.map((name) => `https://${name}/`),
      `${host}:8443/`,
      'https://user:password@203.0.113.7/',
      'http://203.0.113.7/'
    ]
    const refused = await stored([
      ...places.map((url): [string] => [url]),
      ...places.map((url, index): [string, () => Response] => [`${host}/sent-${index}`, redirect(url)])
    ])
    expect(refused).toEqual(refused.map(() => undefined))
    expect(requested.filter((url) => !/^https:\/\/203\.0\.113\.7\/(sent|honest)-/.test(url))).toEqual([])
  })

  it('is never fetched from this computer under another spelling of its address', async () => {
    expect(await stored([['https://[::ffff:127.0.0.1]/']])).toEqual([undefined])
  })
})

describe('a name', () => {
  // EIP-137: the node of foo.eth, which is what its owner is looked up by.
  const node = 'de9b09fd7c5f901e23a3f19fecc54828e9c848539801e86591bd9801b019f84f'
  const owner = '0x1111111111111111111111111111111111111111'
  // The chain's own node goes on answering everyone else afterwards.
  const chain = createVirtualNode(1)
  const { hostname } = new URL(BUILT_IN_CHAINS.find(({ id }) => id === 1)!.rpc.url)
  beforeAll(() => core.desktop.serve(hostname, (request) => chain.handle(request)))
  afterAll(() => core.desktop.serve(hostname, (request) => core.nodes[1].handle(request)))
  const coder = AbiCoder.defaultAbiCoder()
  const word = (hex: string) => `0x${hex.padStart(64, '0')}`
  const resolver = (result: string) => coder.encode(['bytes', 'address'], [result, owner])
  const broken = () => {
    throw new Error('execution reverted')
  }
  const resolve = (name: string) => core.tray.query({ type: 'name.resolve', name })

  it('gives the address the chain has for exactly that name', async () => {
    const asked: string[] = []
    chain.answer('eth_call', ([call]) => {
      asked.push((call as { data: string }).data)
      return resolver(word(owner.slice(2)))
    })
    expect(await resolve('FOO.eth')).toEqual({ ok: true, address: owner })
    expect(asked.filter((data) => data.includes(node))).toHaveLength(1)
    asked.length = 0
    expect(await resolve('foo..eth')).toMatchObject({ ok: false })
    expect(asked).toEqual([])
  })

  it.each<[string, string, () => unknown]>([
    ['nothing', 'foo.eth', () => '0x'],
    ['no address', 'foo.eth', () => resolver(word('0'))],
    ['half an address', 'foo.eth', () => resolver('0x1111')],
    ['more than an address', 'foo.eth', () => resolver(word(`ff${owner.slice(2)}`))],
    ['something that is not bytes', 'foo.eth', () => 'nonsense'],
    ['something that is not text', 'foo.eth', () => ({ address: owner })],
    ['an error', 'foo.eth', broken],
    ['nothing', 'foo.gwei', () => '0x'],
    ['no address', 'foo.gwei', () => word('0')],
    ['more than an address', 'foo.gwei', () => word(`ff${owner.slice(2)}`)],
    ['an error', 'foo.gwei', broken]
  ])('gives no address when the chain answers %s for %s', async (_what, name, answer) => {
    chain.answer('eth_call', answer)
    expect(await resolve(name)).toMatchObject({ ok: false })
  })
})

describe('the tokens Zerion reports', () => {
  const ethereumToken = (last: string) => ({
    chain_id: 'ethereum',
    address: `0x${last.padStart(40, '2')}`,
    decimals: 1
  })
  const position = (last: string, { fungible = {}, ...attributes }: Record<string, unknown> = {}) => {
    return {
      attributes: {
        quantity: { int: '15', numeric: '1.5' },
        fungible_info: {
          name: 'Token',
          symbol: 'TKN',
          implementations: [ethereumToken(last)],
          ...(fungible as object)
        },
        ...attributes
      },
      relationships: { chain: { data: { id: 'ethereum' } } }
    }
  }
  /** Has Zerion give this answer, and gives the tokens Newframe learned from it so far. */
  const refresh = async (answer: unknown) => {
    core.desktop.serve('api.zerion.io', () => {
      core.rest()
      return Response.json(answer)
    })
    const operationId = crypto.randomUUID()
    await core.tray.command({ type: 'portfolio.refresh', operationId })
    await core.tray.until(({ operations }) => operations[operationId].status !== 'pending')
    return Object.values(core.tray.state().tokens.byId).flatMap(({ sources, address }) =>
      sources.includes('portfolio') ? [address.slice(-1)] : []
    )
  }

  it('are used only as far as they make sense', async () => {
    await core.addHotAccount()
    await core.tray.command({
      type: 'settings.update',
      setting: 'auto-discover-tokens',
      provider: 'zerion',
      value: true,
      apiKey: 'key'
    })
    for (const nonsense of [null, { data: 'text' }, { data: [null] }, { data: [position('b'), null] }]) {
      expect(await refresh(nonsense)).toEqual([])
    }
    expect(
      await refresh({
        data: [
          position('a'),
          position('b', { fungible: { symbol: { text: 'TKN' } } }),
          position('b', { fungible: { name: 5 } }),
          position('b', { quantity: { int: 'many' } }),
          position('b', { quantity: { int: '-1' } }),
          position('b', { fungible: { implementations: [] } }),
          position('b', { fungible: { implementations: [{ ...ethereumToken('b'), decimals: 256 }] } }),
          position('b', { fungible: { implementations: [{ ...ethereumToken('b'), decimals: 1.5 }] } }),
          { ...position('b'), relationships: { chain: { data: { id: 'solana' } } } }
        ]
      })
    ).toEqual(['a'])
  })

  it('are not fetched from another service, which would be sent the API key', async () => {
    const asked: string[] = []
    core.desktop.serve('elsewhere.example', ({ url }) => {
      asked.push(url)
      return Response.json({ data: [position('c')] })
    })
    expect(await refresh({ data: [], links: { next: 'https://elsewhere.example/page' } })).toEqual(['a'])
    expect(asked).toEqual([])
  })
})
