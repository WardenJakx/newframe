import { expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { Arch, type AfterPackContext } from 'electron-builder'

import { prepareTorBundle, torEnabledByDefault } from '../build/tor-bundle.ts'

it('refuses a Tor default it does not understand rather than turning Tor off', () => {
  expect(['true', '1', undefined, 'false', '0'].map(torEnabledByDefault)).toEqual([
    true,
    true,
    false,
    false,
    false
  ])
  expect(() => torEnabledByDefault('flase')).toThrow('NEWFRAME_TOR_ENABLED')
})

it('refuses to package a target it has no verified Tor for', async () => {
  const context = { electronPlatformName: 'win32', arch: Arch.arm64 } as AfterPackContext
  await expect(prepareTorBundle(context)).rejects.toThrow('No verified Tor bundle for win32-arm64')
})

it('refuses a Tor archive whose bytes do not match the pinned checksum', async () => {
  const projectDir = mkdtempSync(path.join(tmpdir(), 'newframe-tor-'))
  const cache = path.join(projectDir, 'build', 'tor')
  mkdirSync(cache, { recursive: true })
  writeFileSync(path.join(cache, 'tor-expert-bundle-macos-aarch64-15.0.24.tar.gz'), 'altered')
  const context = {
    electronPlatformName: 'darwin',
    arch: Arch.arm64,
    packager: { projectDir }
  } as AfterPackContext
  await expect(prepareTorBundle(context)).rejects.toThrow('Tor bundle checksum mismatch')
})
