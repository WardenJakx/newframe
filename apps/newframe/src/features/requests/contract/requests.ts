import type {
  MessageTypes,
  SignTypedDataVersion,
  TypedDataV1,
  TypedMessage as BaseTypedMessage
} from '@metamask/eth-sig-util'
import type { AiSessionConnect } from '@newframe/desktop-api/schemas'

import type { Address } from '../../../shared/domain/address.ts'
import type { JSONRPCRequestPayload, RPC } from '../../../shared/domain/rpc.ts'
import type { Token } from '../../tokens/domain/state/token.ts'
import type { TransactionData, TransactionSimulation } from '../../transactions/domain/index.ts'

interface DecodedCallData {
  contractAddress: string
  contractName: string
  source: string
  selector: string
  signature: string
  method: string
  args: Array<{
    name: string
    type: string
    value: string
  }>
}

interface TokenData {
  decimals?: number
  name: string
  symbol: string
  totalSupply?: string
}

export interface Eip712Digests {
  eip712Digest: string
  domainHash: string
  messageHash: string
}

export interface Erc7730Display {
  title: string
  summary?: string
  descriptorPath?: string
  rows: Array<{
    label: string
    value: string
    path?: string
    format?: string
  }>
}

type Action<T> = {
  id: string
  data?: T
  update?: (request: AccountRequest, params: Partial<T>) => void
}

type ChainRequestData = {
  id: number
  type: 'ethereum'
  name: string
  icon?: string
  symbol?: string
  explorer?: string
  primaryRpc?: string
  secondaryRpc?: string
  nativeCurrencyName?: string
}

export enum ReplacementType {
  Speed = 'speed',
  Cancel = 'cancel'
}

export enum RequestMode {
  Normal = 'normal',
  Monitor = 'monitor'
}

export enum RequestStatus {
  Pending = 'pending',
  Sending = 'sending',
  Verifying = 'verifying',
  Confirming = 'confirming',
  Confirmed = 'confirmed',
  Sent = 'sent',
  Declined = 'declined',
  Error = 'error',
  Success = 'success'
}

export type TypedSignatureRequestType = 'signTypedData' | 'signErc20Permit'

type SignatureRequestType = 'sign' | TypedSignatureRequestType

export type RequestType =
  | SignatureRequestType
  | 'transaction'
  | 'aiSession'
  | 'access'
  | 'addChain'
  | 'switchChain'
  | 'addToken'

interface Request {
  type: RequestType
  requestId: string
}

type RequestSourceSummary =
  | {
      kind: 'tray'
      role: 'main-tray' | 'side-tray'
      entrypoint: 'tray' | 'side-tray'
      webContentsId: number
      windowInstanceId: string
    }
  | {
      kind: 'rpc'
      transport: 'http' | 'websocket'
      connectionId: string
      origin: string
      /** Browser origin: the dapp origin the extension relays, or the Origin header a browser sets on a direct connection. */
      dappOrigin?: string
    }
  | {
      kind: 'ai-session'
      sessionId: string
      accountId: string
      expiresAt: number
    }
  | { kind: 'main'; component: string }

export type RequestAuthorization = {
  actionId: string
  decision: 'prompt' | 'autonomous'
  decidedAt: number
  requestSource: RequestSourceSummary
  intent: {
    requestType: RequestType
    account: string
    method: string
  }
}

export type RequestApprovalGate =
  | {
      type: 'signer-compatibility'
      reason: 'incompatible'
      signer: string
      tx: string
      chain: { type: 'ethereum'; id: number }
    }
  | {
      type: 'signer-compatibility'
      reason: 'no-signer'
    }
  | {
      type: 'signer-compatibility'
      reason: 'signer-unavailable'
      signerIds: string[]
    }
  | {
      type: 'gas-fee'
      feeUSD: string
      currentSymbol: string
    }

export type SigningCandidate = {
  accountId: string
  name: string
  address: string
  created: string
  signerType: string
  signerAttached: boolean
  signerStatus: string
  status: 'ready' | 'unavailable' | 'watch-only'
}

export type SigningCapability =
  | { type: 'direct'; status: SigningCandidate['status']; candidates: SigningCandidate[] }
  | {
      type: 'safe'
      status: 'ready' | 'unavailable'
      chainId: number
      configured: boolean
      threshold: number
      coordination: 'service' | 'local-only'
      candidates: SigningCandidate[]
    }

export type SafeMessageProgress = {
  status: 'collecting' | 'complete' | 'failed' | 'cancelled'
  messageHash: string
  threshold: number
  confirmations: string[]
  message?: string
}

export type SafeTransactionProgress = {
  status: 'collecting' | 'ready' | 'preparing' | 'executing' | 'submitted' | 'failed'
  chainId: number
  threshold: number
  confirmations: string[]
  publication: 'local' | 'publishing' | 'published' | 'failed'
  ownerCandidates: SigningCandidate[]
  executorCandidates: SigningCandidate[]
}

export type SafeExecutionMetadata = {
  executorId?: string
  reviewedTransaction?: Omit<TransactionData, 'gasFeesSource'> & {
    gasFeesSource: 'Dapp' | 'Frame'
  }
  submitted?: {
    outerTxHash: string
    executorId: string
  }
}

export type Identity = {
  address: Address
  ens: string
  type: string
}

export interface AccountRequest<T extends RequestType = RequestType> extends Request {
  type: T
  origin: string
  payload: JSONRPCRequestPayload
  account: string
  status?: RequestStatus
  mode?: RequestMode
  notice?: string
  created?: number
  /** Serializable record of the central authority decision for production requests. */
  authorization?: RequestAuthorization
  /** Safe, projected main-owned confirmation gate for the next approval step. */
  approvalGate?: RequestApprovalGate
}

export interface TransactionReceipt {
  gasUsed: string
  blockNumber: string
  effectiveGasPrice?: string
  status?: string
}

interface Approval {
  type: string
  data: unknown
  approved: boolean
}

export type CanonicalAccountRequest = AccountRequest & {
  approvals?: Approval[]
  recognizedActions?: Array<Omit<Action<unknown>, 'update'>>
}

interface Permit {
  deadline: string | number
  spender: string
  value: string | number
  owner: string
  verifyingContract: string
  chainId: number
  nonce: string | number
}

export enum TxClassification {
  CONTRACT_DEPLOY = 'CONTRACT_DEPLOY',
  CONTRACT_CALL = 'CONTRACT_CALL',
  SEND_DATA = 'SEND_DATA',
  NATIVE_TRANSFER = 'NATIVE_TRANSFER'
}

export interface TransactionRequest extends AccountRequest<'transaction'> {
  payload: RPC.SendTransaction.Request
  data: TransactionData
  /** Durable reference to the canonical Safe proposal; never an RPC completion value. */
  safeTxHash?: string
  /** Tray-only authority and progress derived from canonical Safe state. */
  safeTransactionProgress?: SafeTransactionProgress
  /** Reviewed/submitted outer executor transaction, projected from canonical Safe state. */
  safeExecution?: SafeExecutionMetadata
  decodedData?: DecodedCallData
  tokenData?: TokenData
  chainData?: {
    optimism?: {
      l1Fees: string
    }
  }
  simulation?: TransactionSimulation
  tx?: {
    receipt?: TransactionReceipt
    hash?: string
    confirmations: number
  }
  approvals: Approval[]
  locked?: boolean
  automaticFeeUpdateNotice?: {
    previousFee: unknown
  }
  recipient?: string // resolved name
  updatedFees?: boolean
  feeAtTime?: string
  completed?: number
  feesUpdatedByUser: boolean
  recipientType: string
  recognizedActions: Action<unknown>[]
  classification: TxClassification
}

interface SignatureRequestFields {
  chainId: number
  signingCapability?: SigningCapability
  safeMessageProgress?: SafeMessageProgress
}

interface SignRequest extends AccountRequest<'sign'>, SignatureRequestFields {
  /** Tray-only dapp origin projected from the canonical request source. */
  dappOrigin?: string
  data: {
    decodedMessage: string
  }
}

export type TypedData<T extends MessageTypes = MessageTypes> = BaseTypedMessage<T>
export type LegacyTypedData = TypedDataV1

export interface TypedMessage<V extends SignTypedDataVersion = SignTypedDataVersion> {
  data: V extends SignTypedDataVersion.V1 ? LegacyTypedData : TypedData
  version: V
}

export type SignTypedDataRequest = DefaultSignTypedDataRequest | PermitSignatureRequest

export type SignatureRequest = SignTypedDataRequest | SignRequest

interface DefaultSignTypedDataRequest extends AccountRequest<'signTypedData'>, SignatureRequestFields {
  typedMessage: TypedMessage
  digests?: Eip712Digests
  erc7730?: Erc7730Display
}

interface EIP2612PermitDomain {
  chainId: number
  verifyingContract: string
}

export interface EIP2612TypedData {
  types: MessageTypes
  primaryType: 'Permit'
  domain: EIP2612PermitDomain
  message: Omit<Permit, 'chainId' | 'verifyingContract'>
}

interface PermitData extends Omit<Permit, 'spender' | 'verifyingContract'> {
  spender: Identity
  verifyingContract: Identity
}

export interface PermitSignatureRequest extends AccountRequest<'signErc20Permit'>, SignatureRequestFields {
  typedMessage: {
    data: EIP2612TypedData
    version: SignTypedDataVersion
  }
  digests?: Eip712Digests
  erc7730?: Erc7730Display
  permit: PermitData
  tokenData: TokenData
}

export type AccessRequest = AccountRequest<'access'>

export interface AiSessionRequest extends AccountRequest<'aiSession'> {
  data: AiSessionConnect
}

export interface AddChainRequest extends AccountRequest<'addChain'> {
  chain: ChainRequestData
}

export interface AddTokenRequest extends AccountRequest<'addToken'> {
  token: Token
  warning?: string
}
