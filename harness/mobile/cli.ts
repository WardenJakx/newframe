// Drives a running dev loop (`bun run dev:mobile`) by hand:
//   bun run mobile status                        the loop's state and what the phone's camera sees
//   bun run mobile phone <agent-device args…>    any agent-device command on the loop's phone and session
//   bun run mobile launch                        start the phone app again with the loop's launch arguments
//   bun run mobile desktop shot <file.png>       screenshot the desktop tray (`desktop aria` prints its ARIA snapshot)
//   bun run mobile desktop click <role> <name>   press a control in the desktop tray by its role and name
//   bun run mobile desktop fill <label> <text>   type into a desktop tray field by its label
//   bun run mobile show <code>…                  hold codes up to the phone's camera; `putdown` shows the desktop again
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'

import { agentDevice, APP_ID, launchArgs } from './driver.ts'

type LoopState = {
  agentDevice: string[]
  launchArguments: Record<string, string>
  bridge: string
  desktop: string
}

const loopFile = path.resolve(import.meta.dirname, '../../node_modules/.newframe-mobile-loop.json')
const state = (() => {
  try {
    return JSON.parse(readFileSync(loopFile, 'utf8')) as LoopState
  } catch {
    throw new Error(`No dev loop is running in this checkout: start one with bun run dev:mobile`)
  }
})()
const [command, ...rest] = process.argv.slice(2)

function phone(...args: string[]) {
  const result = spawnSync(agentDevice, [...args, ...state.agentDevice], { stdio: 'inherit' })
  process.exitCode = result.status ?? 1
}

async function desktop(action: string | undefined, args: string[]) {
  const commands: Record<string, [route: string, body?: Record<string, string | undefined>]> = {
    shot: ['/shot', { file: path.resolve(args[0] ?? 'desktop.png') }],
    aria: ['/aria'],
    click: ['/click', { role: args[0], name: args[1] }],
    fill: ['/fill', { label: args[0], text: args[1] }]
  }
  const [route, body] = commands[action ?? ''] ?? []
  if (!route) {
    throw new Error('desktop shot <file> | aria | click <role> <name> | fill <label> <text>')
  }
  const response = await fetch(`${state.desktop}${route}`, {
    method: 'POST',
    body: JSON.stringify(body ?? {})
  })
  console.log(await response.text())
  process.exitCode = response.ok ? 0 : 1
}

async function bridge(method: string, route: string, body?: string) {
  const response = await fetch(`${state.bridge}${route}`, { method, body })
  console.log(await response.text())
}

if (command === 'status') {
  console.log(JSON.stringify(state, null, 2))
  await bridge('GET', '/status')
} else if (command === 'phone') {
  phone(...rest)
} else if (command === 'launch') {
  phone('open', APP_ID, '--relaunch', ...launchArgs(state.launchArguments))
} else if (command === 'desktop') {
  await desktop(rest[0], rest.slice(1))
} else if (command === 'show') {
  await bridge('POST', '/show', rest.join('\n'))
} else if (command === 'putdown') {
  await bridge('DELETE', '/show')
} else {
  console.log(readFileSync(import.meta.filename, 'utf8').split('\nimport ')[0])
}
