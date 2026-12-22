import { Interface, keccak256, ZeroHash } from 'ethers'

type Rpc = { id: unknown; method: string; params: unknown[] }
type Answer = (params: unknown[]) => unknown

const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[]) returns ((bool success, bytes returnData)[])'
])

const word = (value: bigint | number) => `0x${value.toString(16)}`

/**
 * A virtual network node. It models what a freshly synced, idle node reports for a chain and accepts any
 * signed transaction. `answer` replaces one method, which is how a test makes the node misbehave; an answer
 * that throws becomes a JSON-RPC error.
 */
export function createVirtualNode(chainId: number) {
  const broadcast: string[] = []
  const requests: Rpc[] = []
  const block = {
    number: word(100),
    hash: `0x${'11'.repeat(32)}`,
    parentHash: `0x${'22'.repeat(32)}`,
    timestamp: word(1_700_000_000),
    baseFeePerGas: word(10n ** 9n),
    gasLimit: word(30_000_000),
    gasUsed: word(15_000_000),
    transactions: []
  }
  const answers: Record<string, Answer> = {
    eth_chainId: () => word(chainId),
    net_version: () => String(chainId),
    eth_blockNumber: () => block.number,
    eth_getBlockByNumber: () => block,
    eth_gasPrice: () => word(2n * 10n ** 9n),
    eth_maxPriorityFeePerGas: () => word(10n ** 9n),
    eth_feeHistory: () => ({
      oldestBlock: block.number,
      baseFeePerGas: [block.baseFeePerGas, block.baseFeePerGas],
      gasUsedRatio: [0.5],
      reward: [[word(10n ** 9n)]]
    }),
    eth_getBalance: () => word(10n ** 18n),
    eth_getTransactionCount: () => word(7),
    eth_getCode: () => '0x',
    // Contracts are not modelled: a batched read finds a zero in every contract, and any other call finds no code.
    eth_call: ([call]) => {
      const batch = multicall.parseTransaction({ data: String((call as { data?: unknown }).data) })
      return batch
        ? multicall.encodeFunctionResult('aggregate3', [
            (batch.args[0] as unknown[]).map(() => ({ success: true, returnData: ZeroHash }))
          ])
        : '0x'
    },
    eth_estimateGas: () => word(21_000),
    eth_getTransactionReceipt: () => null,
    eth_getTransactionByHash: () => null,
    eth_sendRawTransaction: ([raw]) => {
      broadcast.push(String(raw))
      return keccak256(String(raw))
    }
  }

  const respond = ({ id, method, params }: Rpc) => {
    requests.push({ id, method, params })
    if (!Object.hasOwn(answers, method)) {
      return { jsonrpc: '2.0', id, error: { code: -32601, message: `${method} is not modelled` } }
    }
    try {
      return { jsonrpc: '2.0', id, result: answers[method](params) }
    } catch (error) {
      return { jsonrpc: '2.0', id, error: { code: -32000, message: (error as Error).message } }
    }
  }

  return {
    /** Raw transactions the node was asked to broadcast. */
    broadcast,
    requests,
    answer: (method: string, answer: Answer) => {
      answers[method] = answer
    },
    async handle(this: void, request: Request) {
      const body = (await request.json()) as Rpc | Rpc[]
      return Response.json(Array.isArray(body) ? body.map(respond) : respond(body))
    }
  }
}
