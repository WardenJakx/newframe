import {
  FlashAssetSchema,
  FlashOrderTypeSchema,
  FlashQuoteSchema as DomainFlashQuoteSchema,
  FlashTradeSideSchema
} from '@newframe/flash/schemas'
import { AddressBookNameSchema } from '@newframe/schema/addressBook'
import { z } from 'zod'

import { SafeProposalSimulationSchema } from '../../features/accounts/domain/safe.ts'
import { TransactionApprovalAdjustmentsSchema } from '../../features/transactions/domain/approval.ts'
import {
  FLASH_MAX_TWAP_BUCKET_COUNT,
  FLASH_MAX_TWAP_DURATION_SECONDS,
  FLASH_MIN_TWAP_BUCKET_COUNT,
  FLASH_MIN_TWAP_DURATION_SECONDS
} from '../../features/transactions/trade/domain/policy.ts'
import { AirGapRequestReferenceSchema } from '../../platform/signing/domain/airgap.ts'
import { PortfolioProviderIdSchema } from './state/main.ts'

const AddressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/)
const ChainIdSchema = z.number().int().positive()
const ErrorMessageSchema = z.string().max(1_000).optional()
const IdempotencyKeySchema = z.uuid()

const TypedDataFieldSchema = z.strictObject({
  name: z.string().min(1).max(128),
  type: z.string().min(1).max(128)
})

export const TypedDataV4Schema = z
  .strictObject({
    domain: z.record(z.string().max(128), z.json()),
    message: z.record(z.string().max(128), z.json()),
    primaryType: z.string().min(1).max(128),
    types: z.record(z.string().max(128), z.array(TypedDataFieldSchema).max(256))
  })
  .refine((value) => JSON.stringify(value).length <= 1_000_000, 'Typed data is too large')
export type TypedDataV4 = z.infer<typeof TypedDataV4Schema>

const FlashTriggerSchema = z.strictObject({
  notionalPrice: z.string().min(1).max(128),
  triggerType: z.enum(['lower', 'upper'])
})
const FlashQuoteDisplayActionSchema = z.strictObject({
  id: z.string().min(1).max(256),
  kind: z.enum(['wrap', 'approve']),
  label: z.string().min(1).max(256),
  asset: FlashAssetSchema,
  amount: z.string().max(128),
  amountRaw: z.string().max(128)
})

export const FlashQuoteDisplaySchema = DomainFlashQuoteSchema.omit({ raw: true, actions: true }).extend({
  id: z.string().min(1).max(256),
  actions: z
    .strictObject({
      wrap: FlashQuoteDisplayActionSchema.nullable().optional(),
      approval: FlashQuoteDisplayActionSchema.nullable().optional()
    })
    .optional(),
  nextAction: z.enum(['wrap', 'approve', 'sign']),
  requiresPermit: z.boolean()
})
export type FlashQuoteDisplay = z.infer<typeof FlashQuoteDisplaySchema>

const FlashOptionalOrderFields = {
  startTime: z.string().max(128).optional(),
  durationSeconds: z
    .number()
    .int()
    .min(FLASH_MIN_TWAP_DURATION_SECONDS)
    .max(FLASH_MAX_TWAP_DURATION_SECONDS)
    .optional(),
  expireTime: z.string().max(128).optional(),
  limitNotionalPrice: z.string().max(128).optional(),
  maxPriceImpact: z.string().max(128).optional(),
  quickTrade: z.literal(true).optional(),
  slippage: z.string().max(128).optional(),
  triggers: z.array(FlashTriggerSchema).max(2).optional(),
  twapBucketCount: z
    .number()
    .int()
    .min(FLASH_MIN_TWAP_BUCKET_COUNT)
    .max(FLASH_MAX_TWAP_BUCKET_COUNT)
    .optional()
}

export const FlashQuoteRequestSchema = z
  .strictObject({
    contraAsset: FlashAssetSchema,
    inputAmount: z.string().min(1).max(128),
    orderType: FlashOrderTypeSchema,
    qty: z.string().min(1).max(128),
    side: FlashTradeSideSchema,
    targetAsset: FlashAssetSchema,
    ...FlashOptionalOrderFields
  })
  .refine(
    ({ contraAsset, orderType, targetAsset }) =>
      contraAsset.chainId === targetAsset.chainId || orderType === 'market',
    'Cross-chain Flash quotes only support market orders'
  )

export type FlashQuoteRequest = z.infer<typeof FlashQuoteRequestSchema>

const AccountSelectCommandSchema = z.strictObject({
  type: z.literal('account.select'),
  accountId: z.string().min(1).max(256)
})

const OperationIdSchema = z.string().min(1).max(256)
const ProfileIdSchema = z.string().min(1).max(256)
const ProfileNameSchema = z.string().trim().min(1).max(50)

const ProfileSelectCommandSchema = z.strictObject({
  type: z.literal('profile.select'),
  operationId: OperationIdSchema,
  profileId: ProfileIdSchema
})
export type ProfileSelectCommand = z.infer<typeof ProfileSelectCommandSchema>

const ProfileCreateCommandSchema = z.strictObject({
  type: z.literal('profile.create'),
  operationId: OperationIdSchema,
  name: ProfileNameSchema,
  accountIds: z
    .array(z.string().min(1).max(256))
    .max(1_000)
    .refine((ids) => new Set(ids).size === ids.length, 'Account IDs must be unique')
    .optional()
})
export type ProfileCreateCommand = z.infer<typeof ProfileCreateCommandSchema>

const ProfileUpdateCommandSchema = z.strictObject({
  type: z.literal('profile.update'),
  operationId: OperationIdSchema,
  profileId: ProfileIdSchema,
  name: ProfileNameSchema
})
export type ProfileUpdateCommand = z.infer<typeof ProfileUpdateCommandSchema>

const ProfileDeleteCommandSchema = z.strictObject({
  type: z.literal('profile.delete'),
  operationId: OperationIdSchema,
  profileId: ProfileIdSchema
})
export type ProfileDeleteCommand = z.infer<typeof ProfileDeleteCommandSchema>

const ProfileMovableAccountsQuerySchema = z.strictObject({
  type: z.literal('profile.movable-accounts')
})
export type ProfileMovableAccountsQuery = z.infer<typeof ProfileMovableAccountsQuerySchema>

const ProfileMovableAccountSchema = z.strictObject({
  accountType: z.string().optional(),
  id: z.string().min(1).max(256),
  address: z.string().min(1).max(256),
  name: z.string().max(256),
  profileId: ProfileIdSchema
})

const ProfileMovableAccountsResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    accounts: z.array(ProfileMovableAccountSchema).max(1_000)
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'operation_failed'])
  })
])

const RequestCreateCommandSchema = z.union([
  z.strictObject({
    type: z.literal('request.create'),
    operationId: OperationIdSchema,
    asset: z.strictObject({
      address: AddressSchema,
      chainId: ChainIdSchema
    }),
    amount: z
      .string()
      .regex(/^[1-9][0-9]{0,77}$/)
      .max(78),
    recipient: z.string().trim().min(1).max(512)
  }),
  z.strictObject({
    type: z.literal('request.create'),
    operationId: OperationIdSchema,
    quoteId: z.string().min(1).max(256),
    action: z.enum(['wrap', 'approve'])
  })
])
type RequestCreateCommand = z.infer<typeof RequestCreateCommandSchema>
export type SendRequestCommand = Extract<RequestCreateCommand, { asset: unknown }>
export type TradeRequestCommand = Extract<RequestCreateCommand, { quoteId: string }>

const TradeSubmitCommandSchema = z.strictObject({
  type: z.literal('trade.submit'),
  operationId: OperationIdSchema,
  quoteId: z.string().min(1).max(256)
})
export type TradeSubmitCommand = z.infer<typeof TradeSubmitCommandSchema>

const OperationCancelCommandSchema = z.strictObject({
  type: z.literal('operation.cancel'),
  operationId: OperationIdSchema
})
export type OperationCancelCommand = z.infer<typeof OperationCancelCommandSchema>

const SideTrayCloseCommandSchema = z.strictObject({ type: z.literal('side-tray.close') })

const TrayContextMenuCommandSchema = z.strictObject({
  type: z.literal('tray.context-menu'),
  x: z.number().nonnegative().max(100_000),
  y: z.number().nonnegative().max(100_000)
})
export type TrayContextMenuCommand = z.infer<typeof TrayContextMenuCommandSchema>

const NameResolveQuerySchema = z.strictObject({
  type: z.literal('name.resolve'),
  name: z.string().trim().min(1).max(255)
})

export type NameResolveQuery = z.infer<typeof NameResolveQuerySchema>

const NameResolveResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), address: z.string().regex(/^0x[0-9a-fA-F]{40}$/) }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'not_found', 'resolution_failed'])
  })
])

const AddressChainUsageQuerySchema = z.strictObject({
  type: z.literal('address.chain-usage'),
  addresses: z.array(AddressSchema).min(1).max(20)
})

export type AddressChainUsageQuery = z.infer<typeof AddressChainUsageQuerySchema>

const AddressChainUsageSchema = z.strictObject({
  address: AddressSchema,
  chainIds: z.array(ChainIdSchema).max(100),
  complete: z.boolean()
})

const AddressChainUsageResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    usage: z.array(AddressChainUsageSchema).max(20)
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'lookup_failed'])
  })
])

const FlashQuoteQuerySchema = z.strictObject({
  type: z.literal('flash.quote'),
  request: FlashQuoteRequestSchema
})

export type FlashQuoteQuery = z.infer<typeof FlashQuoteQuerySchema>

export const FlashQuoteResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    quoteId: z.string().min(1).max(256),
    quote: FlashQuoteDisplaySchema
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'no_current_account', 'quote_failed']),
    message: ErrorMessageSchema
  })
])

export type FlashQuoteResult = z.infer<typeof FlashQuoteResultSchema>

const QueryBoundaryFailureSchema = z.strictObject({
  ok: z.literal(false),
  error: z.enum(['invalid_query', 'unauthorized']),
  message: ErrorMessageSchema.optional()
})
type QueryBoundaryFailure = z.infer<typeof QueryBoundaryFailureSchema>

export const CommandResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true) }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_command', 'unauthorized', 'not_found', 'request_not_found', 'operation_failed']),
    message: ErrorMessageSchema.optional()
  })
])
export type CommandResult = z.infer<typeof CommandResultSchema>

const ClipboardWriteCommandSchema = z.strictObject({
  type: z.literal('clipboard.write'),
  text: z.string().min(1).max(100_000)
})

const ExternalOpenCommandSchema = z.strictObject({
  type: z.literal('external.open'),
  url: z.url({ protocol: /^https:$/ }).max(4_096)
})

const ExplorerOpenCommandSchema = z.strictObject({
  type: z.literal('explorer.open'),
  chainId: ChainIdSchema,
  transactionHash: z
    .string()
    .regex(/^0x[0-9a-fA-F]{64}$/)
    .optional()
})

const TokenSchema = z.strictObject({
  address: AddressSchema,
  chainId: ChainIdSchema,
  decimals: z.number().int().min(0).max(255),
  logoURI: z.string().max(4_096).default(''),
  name: z.string().trim().min(1).max(128),
  symbol: z.string().trim().min(1).max(32)
})
export type WalletToken = z.infer<typeof TokenSchema>

const TokenAddCommandSchema = z.strictObject({
  type: z.literal('token.add'),
  operationId: OperationIdSchema,
  token: TokenSchema
})
export type TokenAddCommand = z.infer<typeof TokenAddCommandSchema>

const TokenRemoveCommandSchema = z.strictObject({
  type: z.literal('token.remove'),
  address: AddressSchema,
  chainId: ChainIdSchema
})

const TokenImageHydrateCommandSchema = z.strictObject({
  type: z.literal('token.image-hydrate'),
  tokenId: z
    .string()
    .max(128)
    .regex(/^\d+:0x[0-9a-fA-F]{40}$/)
})

const OriginRemoveCommandSchema = z.strictObject({
  type: z.literal('origin.remove'),
  originId: OperationIdSchema
})

const WarningToggleCommandSchema = z.strictObject({
  type: z.literal('warning.toggle'),
  warning: z.enum(['explorer', 'gas-fee', 'signer-compatibility'])
})
export type WarningToggleCommand = z.infer<typeof WarningToggleCommandSchema>

const RequestWarningConfirmCommandSchema = z.strictObject({
  type: z.literal('request.warning-confirm'),
  requestId: OperationIdSchema,
  gate: z.enum(['signer-compatibility', 'gas-fee'])
})

const ChainRemoveCommandSchema = z.strictObject({
  type: z.literal('chain.remove'),
  chainId: ChainIdSchema
})

const SignerSessionStartCommandSchema = z.strictObject({
  type: z.literal('signer.session-start'),
  operationId: OperationIdSchema,
  signerId: OperationIdSchema
})
export type SignerSessionStartCommand = z.infer<typeof SignerSessionStartCommandSchema>

const AccountRemoveCommandSchema = z.strictObject({
  type: z.literal('account.remove'),
  address: AddressSchema,
  removeSeedSigner: z.boolean().optional(),
  keepName: z.boolean().optional()
})

const AddressBookEntrySchema = z.strictObject({
  address: AddressSchema,
  name: AddressBookNameSchema
})

const AddressBookSaveCommandSchema = AddressBookEntrySchema.extend({
  type: z.literal('address-book.save')
})
export type AddressBookSaveCommand = z.infer<typeof AddressBookSaveCommandSchema>

const AddressBookRemoveCommandSchema = z.strictObject({
  type: z.literal('address-book.remove'),
  address: AddressSchema
})
export type AddressBookRemoveCommand = z.infer<typeof AddressBookRemoveCommandSchema>

const AddressBookImportCommandSchema = z.strictObject({
  type: z.literal('address-book.import'),
  entries: z.array(AddressBookEntrySchema).min(1).max(10_000)
})
export type AddressBookImportCommand = z.infer<typeof AddressBookImportCommandSchema>

const SignerRefreshCommandSchema = z.strictObject({
  type: z.literal('signer.refresh'),
  operationId: OperationIdSchema,
  signerId: OperationIdSchema,
  accountCount: z.number().int().min(5).max(100).multipleOf(5).optional()
})
export type SignerRefreshCommand = z.infer<typeof SignerRefreshCommandSchema>

const TokenLookupQuerySchema = z.strictObject({
  type: z.literal('token.lookup'),
  address: AddressSchema,
  chainId: ChainIdSchema
})
export type TokenLookupQuery = z.infer<typeof TokenLookupQuerySchema>

const TokenLookupResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    token: z.strictObject({
      decimals: z.number().int().min(0).max(255),
      name: z.string().max(128),
      symbol: z.string().max(32),
      totalSupply: z.string().max(256)
    })
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'not_found', 'lookup_failed'])
  })
])

const BoundedPasswordSchema = z.string().max(1_024)
const RabbyPayloadSchema = z.string().min(1).max(2_000_000)
const RabbyPreviewQuerySchema = z.strictObject({
  type: z.literal('rabby.preview'),
  data: RabbyPayloadSchema,
  password: BoundedPasswordSchema.min(1)
})
export type RabbyPreviewQuery = z.infer<typeof RabbyPreviewQuerySchema>
const RabbyImportCommandSchema = z.strictObject({
  type: z.literal('rabby.import'),
  operationId: OperationIdSchema,
  data: RabbyPayloadSchema,
  password: BoundedPasswordSchema.min(1),
  newframePassword: BoundedPasswordSchema.optional()
})
export type RabbyImportCommand = z.infer<typeof RabbyImportCommandSchema>
const RabbyPreviewResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    accounts: z
      .array(
        z.strictObject({
          address: AddressSchema,
          name: z.string().max(128),
          kind: z.enum(['mnemonic', 'private-key', 'watch', 'safe', 'hardware']),
          chainIds: z.array(ChainIdSchema).max(100).optional(),
          duplicate: z.boolean(),
          warning: z.string().max(256).optional()
        })
      )
      .max(1000),
    importCount: z.number().int().nonnegative().max(1000),
    skipCount: z.number().int().nonnegative().max(1000),
    unsupportedMetadata: z.array(z.string().max(128)).max(10)
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'import_failed']),
    message: ErrorMessageSchema
  })
])
export type RabbyPreviewResult = z.infer<typeof RabbyPreviewResultSchema>
const BoundedNameSchema = z.string().trim().max(128)
const HttpUrlSchema = z.url({ protocol: /^https?:$/ }).max(4_096)
const KeystoreSchema = z
  .looseObject({ version: z.union([z.literal(1), z.literal(3)]) })
  .refine((value) => JSON.stringify(value).length <= 1_000_000, 'Keystore is too large')

const HomeCommandConsumeCommandSchema = z.strictObject({
  type: z.literal('home.command-consume'),
  commandId: z.number().int().positive()
})

const SecurityStatusQuerySchema = z.strictObject({ type: z.literal('security.status') })
export type SecurityStatusQuery = z.infer<typeof SecurityStatusQuerySchema>

const BiometricSummarySchema = z.strictObject({
  enabled: z.boolean(),
  method: z.enum(['', 'native', 'webauthn']),
  credential: z
    .strictObject({
      version: z.literal(1),
      credentialId: z
        .string()
        .regex(/^[0-9a-fA-F]+$/)
        .max(8_192),
      salt: z.string().regex(/^[0-9a-fA-F]{64}$/)
    })
    .optional(),
  nativeAvailable: z.boolean()
})

const SecurityStatusResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    locked: z.boolean(),
    vaultExists: z.boolean(),
    biometricUnlockEnabled: z.boolean(),
    biometricAvailable: z.boolean(),
    biometrics: BiometricSummarySchema
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'operation_failed']),
    message: ErrorMessageSchema
  })
])
export type SecurityStatusResult = z.infer<typeof SecurityStatusResultSchema>

const WebAuthnEnrollmentSchema = z.strictObject({
  status: z.literal('enrolled'),
  credential: z.strictObject({
    version: z.literal(1),
    credentialId: z
      .string()
      .regex(/^[0-9a-fA-F]+$/)
      .max(8_192),
    salt: z.string().regex(/^[0-9a-fA-F]{64}$/)
  }),
  secret: z
    .string()
    .regex(/^[0-9a-fA-F]+$/)
    .min(32)
    .max(512)
})

const SecurityConfigureCommandSchema = z.discriminatedUnion('mode', [
  z.strictObject({
    type: z.literal('security.configure'),
    operationId: OperationIdSchema,
    mode: z.literal('disabled')
  }),
  z.strictObject({
    type: z.literal('security.configure'),
    operationId: OperationIdSchema,
    mode: z.literal('best-available'),
    browser: z.discriminatedUnion('status', [
      WebAuthnEnrollmentSchema,
      z.strictObject({ status: z.literal('unavailable') }),
      z.strictObject({ status: z.literal('failed') })
    ])
  })
])
export type SecurityConfigureCommand = z.infer<typeof SecurityConfigureCommandSchema>

const WalletLockCommandSchema = z.strictObject({
  type: z.literal('wallet.lock'),
  operationId: OperationIdSchema
})
export type WalletLockCommand = z.infer<typeof WalletLockCommandSchema>

const ChainPrimaryRpcSetCommandSchema = z.strictObject({
  type: z.literal('chain.primary-rpc-set'),
  chainId: ChainIdSchema,
  url: HttpUrlSchema
})

const ChainActivationSetCommandSchema = z.strictObject({
  type: z.literal('chain.activation-set'),
  chainId: ChainIdSchema,
  enabled: z.boolean()
})

const SideTrayOpenCommandSchema = z.strictObject({
  type: z.literal('side-tray.open'),
  feature: z.enum(['send', 'trade']),
  assetId: z.string().max(256).optional(),
  chainId: ChainIdSchema.optional()
})
export type SideTrayOpenCommand = z.infer<typeof SideTrayOpenCommandSchema>

const FlashOrderCancelCommandSchema = z.strictObject({
  type: z.literal('flash.order-cancel'),
  operationId: OperationIdSchema,
  orderId: OperationIdSchema
})
export type FlashOrderCancelCommand = z.infer<typeof FlashOrderCancelCommandSchema>

const AccountUpdateCommandSchema = z.union([
  z.strictObject({
    type: z.literal('account.update'),
    operationId: OperationIdSchema,
    accountId: z.string().min(1).max(256),
    profileId: ProfileIdSchema
  }),
  z.strictObject({
    type: z.literal('account.update'),
    accountId: AddressSchema,
    toAccountId: AddressSchema
  }),
  z.strictObject({
    type: z.literal('account.update'),
    accountId: AddressSchema,
    name: BoundedNameSchema.min(1)
  }),
  z.strictObject({
    type: z.literal('account.update'),
    accountId: AddressSchema,
    enabled: z.boolean()
  })
])
export type AccountUpdateCommand = z.infer<typeof AccountUpdateCommandSchema>

const AccountAiSessionsRevokeCommandSchema = z.strictObject({
  type: z.literal('account.ai-sessions-revoke'),
  accountId: AddressSchema
})

const PasswordConfirmationSchema = z.discriminatedUnion('method', [
  z.strictObject({ method: z.literal('password'), password: BoundedPasswordSchema.min(1) }),
  z.strictObject({ method: z.literal('native') })
])
export type PasswordConfirmation = z.infer<typeof PasswordConfirmationSchema>

const AccountPrivateKeyExportQuerySchema = z.strictObject({
  type: z.literal('account.private-key-export'),
  accountId: AddressSchema,
  confirmation: PasswordConfirmationSchema
})
export type AccountPrivateKeyExportQuery = z.infer<typeof AccountPrivateKeyExportQuerySchema>

const AccountPrivateKeyExportResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    privateKey: z.string().regex(/^(?:0x)?[0-9a-fA-F]{64}$/)
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum([
      'invalid_query',
      'unauthorized',
      'account_not_found',
      'confirmation_failed',
      'no_password',
      'export_failed'
    ]),
    message: ErrorMessageSchema
  })
])

const AccountPhoneExportQuerySchema = z.strictObject({
  type: z.literal('account.phone-export'),
  accountIds: z.array(AddressSchema).min(1).max(1000),
  confirmation: PasswordConfirmationSchema
})
export type AccountPhoneExportQuery = z.infer<typeof AccountPhoneExportQuerySchema>

const AccountPhoneExportResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    frames: z.array(z.string().max(4096)).min(1).max(10_000)
  }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum([
      'invalid_query',
      'unauthorized',
      'account_not_found',
      'confirmation_failed',
      'no_password',
      'export_failed'
    ]),
    message: ErrorMessageSchema
  })
])

const AccountCreateCommandSchema = z.discriminatedUnion('source', [
  z.strictObject({
    type: z.literal('account.create'),
    source: z.literal('signer'),
    operationId: OperationIdSchema,
    signerId: OperationIdSchema,
    address: AddressSchema,
    name: BoundedNameSchema.optional()
  }),
  z.strictObject({
    type: z.literal('account.create'),
    source: z.literal('watch'),
    operationId: OperationIdSchema,
    addressOrName: z.string().trim().min(1).max(255),
    name: BoundedNameSchema.optional()
  }),
  z.strictObject({
    type: z.literal('account.create'),
    source: z.literal('safe'),
    operationId: OperationIdSchema,
    address: AddressSchema,
    chainId: ChainIdSchema
  })
])
export type AccountCreateCommand = z.infer<typeof AccountCreateCommandSchema>

const AccountRefreshCommandSchema = z.strictObject({
  type: z.literal('account.refresh'),
  accountId: AddressSchema,
  chainId: ChainIdSchema.optional(),
  force: z.boolean().optional()
})
export type AccountRefreshCommand = z.infer<typeof AccountRefreshCommandSchema>
const SafeDiscoverQuerySchema = z.strictObject({
  type: z.literal('safe.discover'),
  address: AddressSchema,
  chainId: ChainIdSchema.optional()
})
const SafeDiscoverResultSchema = z.array(
  z.strictObject({ chainId: ChainIdSchema, name: z.string(), supported: z.boolean() })
)
const SafeSimulateQuerySchema = z.strictObject({
  type: z.literal('safe.simulate'),
  accountId: AddressSchema,
  chainId: ChainIdSchema.max(Number.MAX_SAFE_INTEGER),
  safeTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/)
})
export type SafeSimulateQuery = z.infer<typeof SafeSimulateQuerySchema>

const SafeConfirmationIdentity = {
  accountId: AddressSchema,
  chainId: ChainIdSchema.max(Number.MAX_SAFE_INTEGER),
  safeTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  ownerId: AddressSchema
}

const SafeExecutionIdentity = {
  accountId: AddressSchema,
  chainId: ChainIdSchema.max(Number.MAX_SAFE_INTEGER),
  safeTxHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
  executorId: AddressSchema
}

const RequestApproveCommandSchema = z.union([
  z.strictObject({
    type: z.literal('request.approve'),
    requestId: OperationIdSchema,
    adjustments: TransactionApprovalAdjustmentsSchema.optional()
  }),
  z.strictObject({
    type: z.literal('request.approve'),
    requestId: OperationIdSchema,
    ownerId: AddressSchema
  }),
  z.strictObject({
    type: z.literal('request.approve'),
    requestId: OperationIdSchema,
    executorId: AddressSchema,
    adjustments: TransactionApprovalAdjustmentsSchema.optional()
  }),
  z.strictObject({
    type: z.literal('request.approve'),
    operationId: OperationIdSchema,
    ...SafeConfirmationIdentity
  }),
  z.strictObject({
    type: z.literal('request.approve'),
    operationId: OperationIdSchema,
    action: z.literal('execute-safe'),
    ...SafeExecutionIdentity,
    adjustments: TransactionApprovalAdjustmentsSchema.optional()
  })
])
export type SafeApprovalCommand = Extract<
  z.infer<typeof RequestApproveCommandSchema>,
  { safeTxHash: string; ownerId: string }
>
export type SafeExecutionCommand = Extract<
  z.infer<typeof RequestApproveCommandSchema>,
  { action: 'execute-safe' }
>
const SafeConfirmationStatusQuerySchema = z.strictObject({
  type: z.literal('safe.confirmation-status'),
  ...SafeConfirmationIdentity
})
export type SafeConfirmationStatusQuery = z.infer<typeof SafeConfirmationStatusQuerySchema>
const SafeConfirmationStatusSchema = z.strictObject({
  status: z.enum([
    'idle',
    'local',
    'signing',
    'reconciling',
    'publishing',
    'published',
    'ready',
    'preparing',
    'executing',
    'submitted',
    'failed',
    'publication_failed',
    'cancelled',
    'signing_failed',
    'validation_failed'
  ]),
  operationId: OperationIdSchema.optional(),
  message: z.string().max(256).optional()
})
export type SafeConfirmationStatus = z.infer<typeof SafeConfirmationStatusSchema>

const SafeOuterTransactionSchema = z.strictObject({
  chainId: z.string().regex(/^0x[0-9a-fA-F]+$/),
  type: z.string().regex(/^0x[0-9a-fA-F]+$/),
  gasFeesSource: z.enum(['Dapp', 'Frame']),
  from: AddressSchema,
  to: AddressSchema,
  value: z.string().regex(/^0x[0-9a-fA-F]+$/),
  data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/),
  nonce: z.string().regex(/^0x[0-9a-fA-F]+$/),
  gasLimit: z.string().regex(/^0x[0-9a-fA-F]+$/),
  gasPrice: z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/)
    .optional(),
  maxFeePerGas: z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/)
    .optional(),
  maxPriorityFeePerGas: z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/)
    .optional(),
  warning: z.string().max(2000).optional()
})
const SafeExecutionPrepareQuerySchema = z.strictObject({
  type: z.literal('safe.execution-prepare'),
  ...SafeExecutionIdentity
})
const SafeExecutionPrepareResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({
    ok: z.literal(true),
    transaction: SafeOuterTransactionSchema,
    warnings: z.array(z.string().max(2000)).max(20)
  }),
  z.strictObject({ ok: z.literal(false), error: z.string().max(500) })
])

const KeystoreLocateQuerySchema = z.strictObject({ type: z.literal('keystore.locate') })
export type KeystoreLocateQuery = z.infer<typeof KeystoreLocateQuerySchema>

export const KeystoreLocateResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), keystore: KeystoreSchema }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'not_found', 'invalid_keystore', 'operation_failed']),
    message: ErrorMessageSchema
  })
])

const SignerImportCommandSchema = z.discriminatedUnion('source', [
  z.strictObject({
    type: z.literal('signer.import'),
    operationId: OperationIdSchema,
    source: z.literal('phrase'),
    phrase: z.string().trim().min(1).max(2_048),
    framePassword: BoundedPasswordSchema,
    accountName: BoundedNameSchema.optional()
  }),
  z.strictObject({
    type: z.literal('signer.import'),
    operationId: OperationIdSchema,
    source: z.literal('private-key'),
    privateKey: z.string().regex(/^(?:0x)?[0-9a-fA-F]{64}$/),
    framePassword: BoundedPasswordSchema,
    accountName: BoundedNameSchema.optional()
  }),
  z.strictObject({
    type: z.literal('signer.import'),
    operationId: OperationIdSchema,
    source: z.literal('keystore'),
    keystore: KeystoreSchema,
    keystorePassword: BoundedPasswordSchema.min(1),
    framePassword: BoundedPasswordSchema,
    accountName: BoundedNameSchema.optional()
  }),
  z.strictObject({
    type: z.literal('signer.import'),
    source: z.literal('lattice'),
    operationId: OperationIdSchema,
    deviceId: z.string().trim().min(1).max(128),
    deviceName: z.string().trim().min(1).max(128)
  }),
  z.strictObject({
    type: z.literal('signer.import'),
    source: z.literal('airgap'),
    operationId: z.uuid()
  })
])
export type SignerImportCommand = z.infer<typeof SignerImportCommandSchema>

const SignerDisconnectCommandSchema = z.strictObject({
  type: z.literal('signer.disconnect'),
  operationId: OperationIdSchema,
  signerId: OperationIdSchema
})
export type SignerDisconnectCommand = z.infer<typeof SignerDisconnectCommandSchema>

const PortfolioRefreshCommandSchema = z.strictObject({
  type: z.literal('portfolio.refresh'),
  operationId: OperationIdSchema
})

const SettingsBooleanSchema = z.discriminatedUnion('setting', [
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.enum([
      'autohide',
      'tor-enabled',
      'launch',
      'reveal',
      'menubar-gas-price',
      'show-local-name-with-ens',
      'show-testnets',
      'shortcut-enabled',
      'shortcut-configuring'
    ]),
    value: z.boolean()
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('auto-discover-tokens'),
    provider: PortfolioProviderIdSchema,
    value: z.boolean(),
    apiKey: z.string().trim().max(512).optional()
  })
])

const ShortcutUpdateSchema = z.strictObject({
  modifierKeys: z.array(z.enum(['Alt', 'Control', 'Meta', 'Super', 'CommandOrCtrl'])).max(5),
  shortcutKey: z
    .string()
    .max(32)
    .regex(
      /^(?:Comma|Period|Forwardslash|Slash|Tab|Space|Enter|Escape|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[01])|Digit[0-9]|Key[A-Z]|Numpad(?:Divide|Multiply|Subtract|Add|Decimal|[0-9]))$/
    ),
  enabled: z.boolean(),
  configuring: z.boolean()
})

const SettingsUpdateCommandSchema = z.discriminatedUnion('setting', [
  ...SettingsBooleanSchema.options,
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('gas-fee-level'),
    chainId: ChainIdSchema,
    value: z.enum(['asap', 'fast', 'standard', 'slow'])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('trezor-derivation'),
    value: z.enum(['standard', 'legacy', 'testnet'])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('ledger-derivation'),
    value: z.enum(['live', 'legacy', 'standard', 'testnet'])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('lattice-derivation'),
    value: z.enum(['standard', 'legacy', 'live'])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('lattice-account-limit'),
    value: z.union([z.literal(5), z.literal(10), z.literal(20), z.literal(40)])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('lattice-endpoint-mode'),
    value: z.enum(['default', 'custom'])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('lattice-endpoint'),
    value: z.union([z.literal(''), HttpUrlSchema])
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('portfolio-api-key'),
    value: z.string().trim().max(512)
  }),
  z.strictObject({
    type: z.literal('settings.update'),
    setting: z.literal('summon-shortcut'),
    value: ShortcutUpdateSchema
  })
])
export type SettingsUpdateCommand = z.infer<typeof SettingsUpdateCommandSchema>

const WalletResetCommandSchema = z.strictObject({
  type: z.literal('wallet.reset'),
  operationId: OperationIdSchema,
  scope: z.enum(['saved-data', 'all-settings-data'])
})
export type WalletResetCommand = z.infer<typeof WalletResetCommandSchema>

const AppQuitCommandSchema = z.strictObject({ type: z.literal('app.quit') })
const AppRestartCommandSchema = z.strictObject({ type: z.literal('app.restart') })

const AccountAccessGrantClearCommandSchema = z.strictObject({
  type: z.literal('account-access-grant.clear'),
  accountId: AddressSchema,
  originId: OperationIdSchema.optional()
})

const ChainRequestResolveCommandSchema = z
  .strictObject({
    type: z.literal('chain.request-resolve'),
    approved: z.boolean(),
    requestId: OperationIdSchema.optional(),
    homeCommandId: z.number().int().positive().optional()
  })
  .refine(
    ({ requestId, homeCommandId }) => Number(Boolean(requestId)) + Number(Boolean(homeCommandId)) === 1,
    'Exactly one canonical request identifier is required'
  )
export type ChainRequestResolveCommand = z.infer<typeof ChainRequestResolveCommandSchema>

const NotificationUpdateCommandSchema = z.strictObject({
  type: z.literal('notification.update'),
  notificationId: OperationIdSchema,
  action: z.enum(['dismiss', 'expire'])
})

const SeedGenerateQuerySchema = z.strictObject({ type: z.literal('seed.generate') })
export type SeedGenerateQuery = z.infer<typeof SeedGenerateQuerySchema>

const SeedGenerateResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), phrase: z.string().trim().min(1).max(2_048) }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['invalid_query', 'unauthorized', 'operation_failed']),
    message: ErrorMessageSchema
  })
])

const SecurityUnlockCommandSchema = z.discriminatedUnion('method', [
  z.strictObject({
    type: z.literal('security.unlock'),
    operationId: OperationIdSchema,
    method: z.literal('password'),
    password: BoundedPasswordSchema.min(1)
  }),
  z.strictObject({
    type: z.literal('security.unlock'),
    operationId: OperationIdSchema,
    method: z.literal('native')
  }),
  z.strictObject({
    type: z.literal('security.unlock'),
    operationId: OperationIdSchema,
    method: z.literal('webauthn'),
    secret: z
      .string()
      .regex(/^[0-9a-fA-F]+$/)
      .min(32)
      .max(512)
  })
])
export type SecurityUnlockCommand = z.infer<typeof SecurityUnlockCommandSchema>

const RequestRejectCommandSchema = z.strictObject({
  type: z.literal('request.reject'),
  requestId: OperationIdSchema
})

const AccessRequestResolveCommandSchema = z.strictObject({
  type: z.literal('request.access-resolve'),
  requestId: OperationIdSchema,
  approved: z.boolean()
})

const AiSessionRequestResolveCommandSchema = z.strictObject({
  type: z.literal('request.ai-session-resolve'),
  requestId: OperationIdSchema,
  approved: z.boolean()
})

const SwitchChainRequestResolveCommandSchema = z.strictObject({
  type: z.literal('request.switch-chain-resolve'),
  requestId: OperationIdSchema,
  approved: z.boolean()
})

const RequestClearOriginCommandSchema = z.strictObject({
  type: z.literal('request.clear-origin'),
  accountId: AddressSchema,
  originId: OperationIdSchema
})

const RequestApprovalConfirmCommandSchema = z.strictObject({
  type: z.literal('request.approval-confirm'),
  requestId: OperationIdSchema,
  approvalType: z.enum(['approveOtherChain', 'approveGasLimit'])
})

const TokenApprovalAmountSchema = z
  .string()
  .max(78)
  .regex(/^(?:0x[0-9a-fA-F]{1,64}|[0-9]{1,78})$/)

const RequestTokenApprovalUpdateCommandSchema = z.discriminatedUnion('requestKind', [
  z.strictObject({
    type: z.literal('request.token-approval-update'),
    requestKind: z.literal('transaction'),
    requestId: OperationIdSchema,
    actionId: z.literal('erc20:approve'),
    amount: TokenApprovalAmountSchema
  }),
  z.strictObject({
    type: z.literal('request.token-approval-update'),
    requestKind: z.literal('permit'),
    requestId: OperationIdSchema,
    amount: TokenApprovalAmountSchema
  })
])
export type RequestTokenApprovalUpdateCommand = z.infer<typeof RequestTokenApprovalUpdateCommandSchema>

const TransactionReplaceCommandSchema = z.strictObject({
  type: z.literal('transaction.replace'),
  requestId: OperationIdSchema,
  replacement: z.enum(['cancel', 'speed']),
  idempotencyKey: IdempotencyKeySchema
})
export type TransactionReplaceCommand = z.infer<typeof TransactionReplaceCommandSchema>

const PanelRequestOpenCommandSchema = z.strictObject({
  type: z.literal('panel.request-open'),
  requestId: OperationIdSchema
})

const PanelBackCommandSchema = z.strictObject({
  type: z.literal('panel.back'),
  steps: z.number().int().min(1).max(10).default(1)
})

const AddTokenReviewCommandSchema = z.strictObject({
  type: z.literal('request.add-token-review'),
  requestId: OperationIdSchema
})

const AddChainReviewCommandSchema = z.strictObject({
  type: z.literal('request.add-chain-review'),
  requestId: OperationIdSchema
})

const ExtensionRespondCommandSchema = z.strictObject({
  type: z.literal('extension.respond'),
  extensionId: z.string().trim().min(1).max(4_096),
  approved: z.boolean()
})

const ExtensionForgetCommandSchema = z.strictObject({
  type: z.literal('extension.forget'),
  extensionId: z.string().trim().min(1).max(4_096)
})

const ExtensionAccessOpenCommandSchema = z.strictObject({
  type: z.literal('extension.access-open'),
  extensionId: z.string().trim().min(1).max(4_096)
})

const ExtensionAccessRespondCommandSchema = z.strictObject({
  type: z.literal('extension.access-respond'),
  extensionId: z.string().trim().min(1).max(4_096),
  // Omitted when the human dismisses the prompt without changing access.
  grant: z
    .strictObject({
      all: z.boolean(),
      accountIds: z.array(z.string().min(1).max(256)).max(1_000)
    })
    .optional()
})

const UpdaterRespondCommandSchema = z.strictObject({
  type: z.literal('updater.respond'),
  action: z.enum(['restart', 'install', 'later', 'skip', 'dismiss-ready'])
})
export type UpdaterRespondCommand = z.infer<typeof UpdaterRespondCommandSchema>

const TrayMouseoutCommandSchema = z.strictObject({ type: z.literal('tray.mouseout') })

type OperationContract = {
  input: z.ZodType
  result: z.ZodType
}

function defineOperationContracts<const TContracts extends Record<string, OperationContract>>(
  contracts: TContracts
) {
  return contracts
}

const acknowledged = <TInput extends z.ZodType>(input: TInput) => ({
  input,
  result: CommandResultSchema
})

const HardwareInputSchema = z.strictObject({
  type: z.literal('signer.session-input'),
  operationId: OperationIdSchema,
  actionId: OperationIdSchema,
  signerId: OperationIdSchema
})
const SignerSessionInputCommandSchema = z.union([
  HardwareInputSchema.extend({ input: z.literal('pin'), value: z.string().regex(/^[1-9]{1,9}$/) }),
  HardwareInputSchema.extend({ input: z.literal('passphrase'), value: z.string().max(256) }),
  HardwareInputSchema.extend({ input: z.literal('device-passphrase') }),
  HardwareInputSchema.extend({ input: z.literal('pair-code'), value: z.string().trim().min(1).max(64) }),
  z.strictObject({
    type: z.literal('signer.session-input'),
    operationId: z.uuid(),
    frame: z.string().min(1).max(4096)
  }),
  AirGapRequestReferenceSchema.extend({
    type: z.literal('signer.session-input'),
    frame: z.string().min(1).max(4096)
  })
])
export type SignerSessionInputCommand = z.infer<typeof SignerSessionInputCommandSchema>

const SignerSessionFinishCommandSchema = z.union([
  z.strictObject({
    type: z.literal('signer.session-finish'),
    operationId: OperationIdSchema,
    signerId: OperationIdSchema,
    outcome: z.enum(['ready', 'cancelled'])
  }),
  z.strictObject({
    type: z.literal('signer.session-finish'),
    operationId: z.uuid()
  }),
  AirGapRequestReferenceSchema.extend({
    type: z.literal('signer.session-finish')
  })
])
export type SignerSessionFinishCommand = z.infer<typeof SignerSessionFinishCommandSchema>

const AirGapRequestQuerySchema = AirGapRequestReferenceSchema.extend({
  type: z.literal('signer.session-frames')
})
const AirGapRequestResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), frames: z.array(z.string().min(1).max(4096)).min(1).max(512) }),
  z.strictObject({
    ok: z.literal(false),
    error: z.enum(['not_found', 'unavailable']),
    message: z.string().max(500).optional()
  })
])

export const commandContracts = defineOperationContracts({
  'account.create': acknowledged(AccountCreateCommandSchema),
  'account.update': acknowledged(AccountUpdateCommandSchema),
  'request.create': acknowledged(RequestCreateCommandSchema),
  'operation.cancel': acknowledged(OperationCancelCommandSchema),
  'signer.session-input': acknowledged(SignerSessionInputCommandSchema),
  'signer.session-finish': acknowledged(SignerSessionFinishCommandSchema),
  'account.ai-sessions-revoke': acknowledged(AccountAiSessionsRevokeCommandSchema),
  'account.select': acknowledged(AccountSelectCommandSchema),
  'account.remove': acknowledged(AccountRemoveCommandSchema),
  'account.refresh': acknowledged(AccountRefreshCommandSchema),
  'address-book.save': acknowledged(AddressBookSaveCommandSchema),
  'address-book.remove': acknowledged(AddressBookRemoveCommandSchema),
  'address-book.import': acknowledged(AddressBookImportCommandSchema),
  'app.quit': acknowledged(AppQuitCommandSchema),
  'app.restart': acknowledged(AppRestartCommandSchema),
  'clipboard.write': acknowledged(ClipboardWriteCommandSchema),
  'side-tray.open': acknowledged(SideTrayOpenCommandSchema),
  'side-tray.close': acknowledged(SideTrayCloseCommandSchema),
  'tray.context-menu': acknowledged(TrayContextMenuCommandSchema),
  'explorer.open': acknowledged(ExplorerOpenCommandSchema),
  'external.open': acknowledged(ExternalOpenCommandSchema),
  'extension.respond': acknowledged(ExtensionRespondCommandSchema),
  'extension.forget': acknowledged(ExtensionForgetCommandSchema),
  'extension.access-open': acknowledged(ExtensionAccessOpenCommandSchema),
  'extension.access-respond': acknowledged(ExtensionAccessRespondCommandSchema),
  'flash.order-cancel': acknowledged(FlashOrderCancelCommandSchema),
  'home.command-consume': acknowledged(HomeCommandConsumeCommandSchema),
  'chain.activation-set': acknowledged(ChainActivationSetCommandSchema),
  'chain.primary-rpc-set': acknowledged(ChainPrimaryRpcSetCommandSchema),
  'chain.remove': acknowledged(ChainRemoveCommandSchema),
  'chain.request-resolve': acknowledged(ChainRequestResolveCommandSchema),
  'notification.update': acknowledged(NotificationUpdateCommandSchema),
  'origin.remove': acknowledged(OriginRemoveCommandSchema),
  'panel.back': acknowledged(PanelBackCommandSchema),
  'panel.request-open': acknowledged(PanelRequestOpenCommandSchema),
  'account-access-grant.clear': acknowledged(AccountAccessGrantClearCommandSchema),
  'portfolio.refresh': acknowledged(PortfolioRefreshCommandSchema),
  'profile.create': acknowledged(ProfileCreateCommandSchema),
  'profile.delete': acknowledged(ProfileDeleteCommandSchema),
  'profile.update': acknowledged(ProfileUpdateCommandSchema),
  'profile.select': acknowledged(ProfileSelectCommandSchema),
  'rabby.import': acknowledged(RabbyImportCommandSchema),
  'request.approve': acknowledged(RequestApproveCommandSchema),
  'request.warning-confirm': acknowledged(RequestWarningConfirmCommandSchema),
  'request.access-resolve': acknowledged(AccessRequestResolveCommandSchema),
  'request.ai-session-resolve': acknowledged(AiSessionRequestResolveCommandSchema),
  'request.add-chain-review': acknowledged(AddChainReviewCommandSchema),
  'request.add-token-review': acknowledged(AddTokenReviewCommandSchema),
  'request.approval-confirm': acknowledged(RequestApprovalConfirmCommandSchema),
  'request.clear-origin': acknowledged(RequestClearOriginCommandSchema),
  'request.reject': acknowledged(RequestRejectCommandSchema),
  'request.switch-chain-resolve': acknowledged(SwitchChainRequestResolveCommandSchema),
  'request.token-approval-update': acknowledged(RequestTokenApprovalUpdateCommandSchema),
  'security.configure': acknowledged(SecurityConfigureCommandSchema),
  'security.unlock': acknowledged(SecurityUnlockCommandSchema),
  'trade.submit': acknowledged(TradeSubmitCommandSchema),
  'settings.update': acknowledged(SettingsUpdateCommandSchema),
  'signer.disconnect': acknowledged(SignerDisconnectCommandSchema),
  'signer.session-start': acknowledged(SignerSessionStartCommandSchema),
  'signer.import': acknowledged(SignerImportCommandSchema),
  'signer.refresh': acknowledged(SignerRefreshCommandSchema),
  'token.add': acknowledged(TokenAddCommandSchema),
  'token.image-hydrate': acknowledged(TokenImageHydrateCommandSchema),
  'token.remove': acknowledged(TokenRemoveCommandSchema),
  'transaction.replace': acknowledged(TransactionReplaceCommandSchema),
  'tray.mouseout': acknowledged(TrayMouseoutCommandSchema),
  'wallet.lock': acknowledged(WalletLockCommandSchema),
  'wallet.reset': acknowledged(WalletResetCommandSchema),
  'updater.respond': acknowledged(UpdaterRespondCommandSchema),
  'warning.toggle': acknowledged(WarningToggleCommandSchema)
})

export const queryContracts = defineOperationContracts({
  'signer.session-frames': { input: AirGapRequestQuerySchema, result: AirGapRequestResultSchema },
  'account.private-key-export': {
    input: AccountPrivateKeyExportQuerySchema,
    result: AccountPrivateKeyExportResultSchema
  },
  'account.phone-export': {
    input: AccountPhoneExportQuerySchema,
    result: AccountPhoneExportResultSchema
  },
  'address.chain-usage': {
    input: AddressChainUsageQuerySchema,
    result: AddressChainUsageResultSchema
  },
  'flash.quote': { input: FlashQuoteQuerySchema, result: FlashQuoteResultSchema },
  'keystore.locate': { input: KeystoreLocateQuerySchema, result: KeystoreLocateResultSchema },
  'name.resolve': { input: NameResolveQuerySchema, result: NameResolveResultSchema },
  'profile.movable-accounts': {
    input: ProfileMovableAccountsQuerySchema,
    result: ProfileMovableAccountsResultSchema
  },
  'security.status': { input: SecurityStatusQuerySchema, result: SecurityStatusResultSchema },
  'rabby.preview': { input: RabbyPreviewQuerySchema, result: RabbyPreviewResultSchema },
  'seed.generate': { input: SeedGenerateQuerySchema, result: SeedGenerateResultSchema },
  'safe.discover': {
    input: SafeDiscoverQuerySchema,
    result: SafeDiscoverResultSchema
  },
  'safe.simulate': { input: SafeSimulateQuerySchema, result: SafeProposalSimulationSchema },
  'safe.confirmation-status': {
    input: SafeConfirmationStatusQuerySchema,
    result: SafeConfirmationStatusSchema
  },
  'safe.execution-prepare': {
    input: SafeExecutionPrepareQuerySchema,
    result: SafeExecutionPrepareResultSchema
  },
  'token.lookup': { input: TokenLookupQuerySchema, result: TokenLookupResultSchema }
})

type InputMap<TContracts extends Record<string, OperationContract>> = {
  [TType in keyof TContracts]: z.infer<TContracts[TType]['input']>
}

type ResultMap<TContracts extends Record<string, OperationContract>> = {
  [TType in keyof TContracts]: z.infer<TContracts[TType]['result']>
}

export type CommandMap = InputMap<typeof commandContracts>
export type QueryMap = InputMap<typeof queryContracts>
export type QueryResultMap = ResultMap<typeof queryContracts>

export type AppCommand = CommandMap[keyof CommandMap]
export type AppQuery = QueryMap[keyof QueryMap]
export type ResultForQuery<TQuery extends AppQuery> = QueryResultMap[TQuery['type']] | QueryBoundaryFailure
