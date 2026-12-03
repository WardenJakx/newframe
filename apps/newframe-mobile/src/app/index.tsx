import { JsonRpcProvider } from 'ethers'
import { useEffect, useState } from 'react'

import { rpcUrl } from '../config.ts'
import { Screen } from '../ui/Screen.tsx'
import { Text } from '../ui/Text.tsx'

// Part A placeholder: proves the build, the launch argument and the network path end to end.
export default function Index() {
  const [block, setBlock] = useState('…')

  useEffect(() => {
    const provider = new JsonRpcProvider(rpcUrl, undefined, { staticNetwork: true })
    const read = () =>
      provider.getBlockNumber().then(
        (number) => setBlock(String(number)),
        () => setBlock('unreachable')
      )
    void read()
    const timer = setInterval(() => void read(), 2_000)
    return () => {
      clearInterval(timer)
      provider.destroy()
    }
  }, [])

  return (
    <Screen>
      <Text variant='title'>Newframe</Text>
      <Text tone='secondary' testID='block-number'>{`Block ${block}`}</Text>
    </Screen>
  )
}
