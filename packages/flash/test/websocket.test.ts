import { expect, it, jest } from 'bun:test'

import { FlashOrderStream, type FlashWebSocket } from '../src/websocket.ts'

// The platform WebSocket: no terminate(), and close() on a dead connection never fires 'close'.
class SilentSocket implements FlashWebSocket {
  readyState = 1
  closed = false
  private readonly listeners = new Map<string, Array<(event: { data: unknown; error?: unknown }) => void>>()
  addEventListener(type: string, listener: (event: { data: unknown; error?: unknown }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener])
  }
  emit(type: string, data?: unknown) {
    this.listeners.get(type)?.forEach((listener) => listener({ data }))
  }
  send() {
    // The test plays the server's frames itself.
  }
  close() {
    this.closed = true
  }
}

it('drops a silent platform socket at the liveness timeout and reconnects without a close event', () => {
  jest.useFakeTimers()
  try {
    const sockets: SilentSocket[] = []
    const availability: boolean[] = []
    const stream = new FlashOrderStream({
      apiKey: 'key',
      funderAddress: '0x0000000000000000000000000000000000000001',
      url: 'ws://flash.test/v1/ws',
      random: () => 0,
      createSocket: () => {
        const socket = new SilentSocket()
        sockets.push(socket)
        return socket
      },
      onAvailabilityChange: (available) => availability.push(available),
      onOrders: () => undefined
    })
    stream.start()
    sockets[0]?.emit('open')
    sockets[0]?.emit(
      'message',
      JSON.stringify({ channel: 'subscriptions', type: 'ack', subscriptions: ['orders'] })
    )
    expect(availability).toEqual([true])

    jest.advanceTimersByTime(15_000)
    expect(sockets[0]?.closed).toBe(true)
    expect(availability).toEqual([true, false])
    jest.advanceTimersByTime(1_000)
    expect(sockets).toHaveLength(2)
    stream.stop()
  } finally {
    jest.useRealTimers()
  }
})
