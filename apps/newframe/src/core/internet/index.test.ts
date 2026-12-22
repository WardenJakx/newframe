import { afterAll, describe, expect, it } from 'bun:test'
import http from 'node:http'

import { SocksProxyAgent } from 'socks-proxy-agent'

import { createInternet, InternetClosedError, type InternetRoute } from './index.ts'

const left: string[] = []
const local = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('local') })
afterAll(() => local.stop(true))

const open = (route: InternetRoute) => {
  const internet = createInternet(async (input) => {
    left.push(new Request(input).url)
    return new Response('remote')
  })
  internet.setRoute(route)
  internet.setOpen(true)
  return internet
}
const direct = new http.Agent()
const dial = (internet: ReturnType<typeof open>, host: string) =>
  internet.nodeAgent(direct).connect({} as http.ClientRequest, { host, port: 443, secureEndpoint: true })

describe('with Tor on', () => {
  it('nothing leaves before Tor has connected, or after it drops', async () => {
    const internet = open({ via: 'tor', socksPort: null })
    const refusesEverything = async () => {
      expect(internet.isOpen()).toBe(false)
      for (const host of ['node.example', '127.0.0.1.evil.example', 'localhost.evil.example', '10.0.0.1']) {
        await expect(internet.request(`https://${host}`)).rejects.toThrow(InternetClosedError)
        expect(() => internet.openWebSocket(`wss://${host}`)).toThrow(InternetClosedError)
        expect(() => dial(internet, host)).toThrow(InternetClosedError)
      }
      expect(left).toEqual([])
    }
    await refusesEverything()
    internet.setRoute({ via: 'tor', socksPort: 9050 })
    expect(internet.isOpen()).toBe(true)
    internet.setRoute({ via: 'tor', socksPort: null })
    await refusesEverything()
  })

  it('sockets the core dials itself go through Tor, which also resolves their names', () => {
    const agent = dial(open({ via: 'tor', socksPort: 9050 }), 'node.example')
    expect(agent).toBeInstanceOf(SocksProxyAgent)
    expect(agent).toMatchObject({ proxy: { host: '127.0.0.1', port: 9050 }, shouldLookup: false })
  })

  it('this computer stays reachable, directly', async () => {
    const internet = open({ via: 'tor', socksPort: null })
    expect(await (await internet.request(local.url)).text()).toBe('local')
    for (const host of ['127.0.0.1', 'localhost', '::1']) {
      expect(dial(internet, host)).toBe(direct)
    }
  })
})

it('without Tor the core dials directly', () => {
  expect(dial(open({ via: 'direct' }), 'node.example')).toBe(direct)
})

it('locking closes the internet whatever the route', async () => {
  for (const route of [{ via: 'direct' }, { via: 'tor', socksPort: 9050 }] as const) {
    const internet = open(route)
    internet.setOpen(false)
    await expect(internet.request('https://node.example')).rejects.toThrow(InternetClosedError)
    expect(() => dial(internet, 'node.example')).toThrow(InternetClosedError)
  }
})
