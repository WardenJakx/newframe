import { beforeEach, expect, it, mock, spyOn } from 'bun:test'

import { internet } from '../../../internet/index.ts'
import { downloadImage } from './download.ts'

type TestResponse = ReturnType<typeof createResponse> | ReturnType<typeof createRedirect>
type LookupResult = Array<{ address: string; family: number }>

const mockFetch = mock<(...args: Parameters<typeof fetch>) => Promise<TestResponse>>()
const mockLookup = mock<(...args: unknown[]) => Promise<LookupResult>>()
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

await mock.module('dns/promises', () => ({
  lookup: (...args: unknown[]) => mockLookup(...args)
}))

function createResponse(body: Buffer, contentType: string, ok = true, contentLength = String(body.length)) {
  return {
    ok,
    status: ok ? 200 : 404,
    headers: {
      get: (name: string) => {
        if (name.toLowerCase() === 'content-type') {
          return contentType
        }
        if (name.toLowerCase() === 'content-length') {
          return contentLength
        }
        return null
      }
    },
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(body)
        controller.close()
      }
    })
  }
}

function createRedirect(location: string, status = 302) {
  return {
    ok: false,
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'location' ? location : null) },
    body: null
  }
}

beforeEach(() => {
  mockFetch.mockReset()
  spyOn(internet, 'request').mockImplementation(async (...args) => (await mockFetch(...args)) as Response)
  mockLookup.mockReset()
  mockLookup.mockResolvedValue([{ address: '93.184.216.34', family: 4 }])
})

it('downloads and returns a persistable base64 image payload', async () => {
  mockFetch.mockResolvedValue(createResponse(png, 'image/png'))

  const image = await downloadImage('https://cdn.example/usdc.png')

  expect(image).toEqual({
    base64: png.toString('base64'),
    contentHash: expect.stringMatching(/^[a-f0-9]{64}$/) as string,
    mimeType: 'image/png',
    sourceUrl: 'https://cdn.example/usdc.png'
  })
})

it('stops reading an image that exceeds the limit without a Content-Length header', async () => {
  mockFetch.mockResolvedValue(createResponse(Buffer.alloc(1024 * 1024 + 1), 'image/png', true, ''))

  await expect(downloadImage('https://cdn.example/large.png')).rejects.toThrow('Image is too large')
})

it('decodes and validates embedded Firefox favicon data', async () => {
  const sourceUrl = `data:image/png;base64,${png.toString('base64')}`

  expect(await downloadImage(sourceUrl)).toEqual({
    base64: png.toString('base64'),
    contentHash: expect.stringMatching(/^[a-f0-9]{64}$/) as string,
    mimeType: 'image/png',
    sourceUrl
  })
  expect(mockFetch).not.toHaveBeenCalled()
})

it('rejects malformed and oversized embedded images', async () => {
  await expect(downloadImage('data:image/png;base64,not_base64')).rejects.toThrow('Invalid embedded image')
  await expect(downloadImage('data:text/html;base64,PGgxPm5vcGU8L2gxPg==')).rejects.toThrow(
    'Invalid embedded image'
  )
  await expect(
    downloadImage(`data:image/png;base64,${Buffer.alloc(1024 * 1024 + 1).toString('base64')}`)
  ).rejects.toThrow('Invalid embedded image')
})

it('uses sniffed bytes when embedded image metadata is mislabeled', async () => {
  const svg = Buffer.from('<svg/>')
  expect(await downloadImage(`data:image/png;base64,${svg.toString('base64')}`)).toMatchObject({
    base64: svg.toString('base64'),
    mimeType: 'image/svg+xml'
  })
})

it('deduplicates concurrent downloads for the same URL', async () => {
  mockFetch.mockResolvedValue(createResponse(png, 'image/png'))
  const target = 'https://cdn.example/shared.png'

  await Promise.all([downloadImage(target), downloadImage(target)])

  expect(mockFetch).toHaveBeenCalledTimes(1)
})

it('rejects non-HTTPS and local image URLs', async () => {
  await expect(downloadImage('ipfs://bafybeihash/icon.png')).rejects.toThrow('Image URL must use HTTPS')
  await expect(downloadImage('https://localhost/usdc.png')).rejects.toThrow(
    'Image URL cannot target local hostnames'
  )
  expect(mockFetch).not.toHaveBeenCalled()
})

it('rejects unsupported image MIME types', async () => {
  mockFetch.mockResolvedValue(createResponse(Buffer.from('<html></html>'), 'text/html'))

  await expect(downloadImage('https://cdn.example/not-an-image')).rejects.toThrow('Unsupported image type')
})

it('rejects redirects to private image URLs', async () => {
  mockFetch.mockResolvedValue(createRedirect('https://127.0.0.1/usdc.png'))

  await expect(downloadImage('https://cdn.example/usdc.png')).rejects.toThrow(
    'Image URL cannot target private addresses'
  )
  expect(mockFetch).toHaveBeenCalledTimes(1)
})

it.each(['image/x-icon', 'image/vnd.microsoft.icon', 'application/octet-stream'])(
  'recognizes ICO bytes with %s content type',
  async (mimeType) => {
    const ico = Buffer.from([0, 0, 1, 0, 1, 0, 16, 16, 0, 0])
    mockFetch.mockResolvedValue(createResponse(ico, mimeType))
    expect(await downloadImage('https://cdn.example/favicon.ico')).toMatchObject({
      mimeType: 'image/x-icon',
      base64: ico.toString('base64')
    })
  }
)

it('leaves name resolution to Tor rather than looking up image hosts locally', async () => {
  const route = spyOn(internet, 'route').mockReturnValue({ via: 'tor', socksPort: 9050 })
  mockFetch.mockResolvedValue(createResponse(png, 'image/png'))

  expect(await downloadImage('https://cdn.example/tor.png')).toMatchObject({ mimeType: 'image/png' })
  expect(mockLookup).not.toHaveBeenCalled()
  route.mockRestore()
})
