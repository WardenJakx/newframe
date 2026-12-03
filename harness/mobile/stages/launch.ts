import { anvilRpcUrl, harnessAccountAddress, localTradeServiceUrl } from '../../newframe/core/config.ts'
import type { MobileStage } from '../types.ts'

async function anvilBlockNumber() {
  const response = await fetch(anvilRpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'eth_blockNumber', params: [] })
  })
  return Number(((await response.json()) as { result: string }).result)
}

/** Proves the loop: the app launches with its settings by launch argument and reads Anvil; the stand-in prices balances. */
export const launchStage: MobileStage = {
  name: 'launch',
  async run({ driver, launchArguments }) {
    await driver.launch(launchArguments)
    const snapshot = await driver.waitForText(/Block \d+/)
    const shown = Number(/Block (\d+)/.exec(snapshot)?.[1])
    const actual = await anvilBlockNumber()
    if (!(shown > 0 && actual - shown <= 5)) {
      throw new Error(`The app shows block ${shown}; Anvil is at ${actual}`)
    }
    await driver.step('launch-block-number')

    const { balances } = (await (
      await fetch(`${localTradeServiceUrl}/v1/balances/${harnessAccountAddress}`)
    ).json()) as {
      balances: Array<{ symbol: string; balance: string; notional: string }>
    }
    const usdc = balances.find((row) => row.symbol === 'USDC')
    if (!usdc || Number(usdc.notional) !== Number(usdc.balance) || Number(usdc.balance) <= 0) {
      throw new Error(`The local Flash balances call did not price USDC: ${JSON.stringify(balances)}`)
    }
    return { shownBlock: shown, anvilBlock: actual, balances }
  }
}
