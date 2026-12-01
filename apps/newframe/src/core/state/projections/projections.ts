import { getProfileAccountIds } from '../../../app/contracts/state/main.ts'
import { accountDisplayName } from '../../../features/accounts/domain/accountDisplayName.ts'
import { accountDisplayType } from '../../../features/accounts/domain/accountDisplayType.ts'
import {
  deriveSigningCapability,
  safeExecutorCandidates,
  safeOwnerCandidates
} from '../../../features/accounts/main/signingCapability.ts'
import { createBalanceSummarySelector } from '../../../features/asset-data/domain/balance/index.ts'
import type { SignatureRequest, TransactionRequest } from '../../../features/requests/contract/requests.ts'
import { isSignatureRequest, isTransactionRequest } from '../../../features/requests/domain/index.ts'
import { OperationRecordSchema, type OperationCollection } from '../../../platform/operations/operation.ts'
import {
  WalletHomeCommandSchema,
  WalletPanelNavigationEntrySchema,
  WalletStatusNotificationSchema,
  WalletOrderRecordSchema,
  type WalletPanelNavigationEntry,
  type SideTrayProjection,
  type TrayProjectionRole,
  type MainTrayProjection
} from '../../../platform/state-sync/contract/projections.ts'
import { verifySafeConfirmation } from '../../services/safe-wallets/integrity.ts'
import { deriveSafeExecutors, deriveSafeOwners } from '../../services/safe-wallets/safeOwners.ts'
import type { CanonicalState } from '../store/state/index.ts'

type CanonicalMain = CanonicalState['main']

export interface TrayProjectionAudience {
  clientType: TrayProjectionRole
  windowInstanceId: string
}

const sameTopLevelReferences = <T extends object>(previous: T | undefined, current: T) =>
  !!previous && Object.keys(current).every((key) => previous[key as keyof T] === current[key as keyof T])

let previousWalletProjection: MainTrayProjection | undefined
let previousProjectedOrdersInput: CanonicalMain['orders'] | undefined
const projectedOrdersByAccount = new Map<string, MainTrayProjection['orders']>()

function projectOrders(
  orders: CanonicalMain['orders'],
  accountAddress?: string
): MainTrayProjection['orders'] {
  const filterProvided = accountAddress !== undefined
  const normalizedAccount = accountAddress?.toLowerCase() ?? ''
  const cacheKey = filterProvided ? `account:${normalizedAccount}` : '*'
  if (orders !== previousProjectedOrdersInput) {
    previousProjectedOrdersInput = orders
    projectedOrdersByAccount.clear()
  }
  const cached = projectedOrdersByAccount.get(cacheKey)
  if (cached) {
    return cached
  }
  if (filterProvided && !normalizedAccount) {
    const empty = {}
    projectedOrdersByAccount.set(cacheKey, empty)
    return empty
  }

  const projected = Object.fromEntries(
    Object.entries(orders).flatMap(([orderId, order]) => {
      if (filterProvided && order.accountAddress.toLowerCase() !== normalizedAccount) {
        return []
      }
      const parsed = WalletOrderRecordSchema.safeParse({
        ...order,
        rawPayload:
          order.rawPayload === undefined
            ? undefined
            : {
                orderId: order.orderId,
                provider: order.provider,
                source: order.source,
                environment: order.environment,
                orderType: order.orderType,
                side: order.side,
                qty: order.qty
              },
        rawStatusPayload:
          order.rawStatusPayload === undefined
            ? undefined
            : {
                orderId: order.orderId,
                status: order.status,
                rawStatus: order.rawStatus,
                spentAmount: order.spentAmount,
                outputAmount: order.outputAmount,
                filledOutputAmount: order.filledOutputAmount,
                averageFillPrice: order.averageFillPrice,
                updatedAt: order.updatedAt,
                terminalAt: order.terminalAt,
                fillHash: order.fillHash,
                fillTransactionHash: order.fillTransactionHash
              }
      })
      return parsed.success ? [[orderId, parsed.data]] : []
    })
  )
  projectedOrdersByAccount.set(cacheKey, projected)
  return projected
}

const operationProjectionCache = new Map<
  string,
  { input: CanonicalState['operations']; result: OperationCollection }
>()
const EMPTY_OPERATIONS: OperationCollection = {}

function projectOperations(
  operations: CanonicalState['operations'],
  audience?: TrayProjectionAudience
): OperationCollection {
  if (!audience?.windowInstanceId) {
    return EMPTY_OPERATIONS
  }
  const key = `${audience.clientType}:${audience.windowInstanceId}`
  const cached = operationProjectionCache.get(key)
  if (cached?.input === operations) {
    return cached.result
  }

  const result = Object.fromEntries(
    Object.entries(operations).flatMap(([id, entry]) => {
      if (
        entry.owner.clientType !== audience.clientType ||
        entry.owner.windowInstanceId !== audience.windowInstanceId
      ) {
        return []
      }
      const parsed = OperationRecordSchema.safeParse(entry.operation)
      return parsed.success && parsed.data.id === id ? [[id, entry.operation]] : []
    })
  )
  const resultKeys = Object.keys(result)
  const stableResult =
    cached &&
    Object.keys(cached.result).length === resultKeys.length &&
    resultKeys.every((id) => cached.result[id] === result[id])
      ? cached.result
      : result
  operationProjectionCache.set(key, { input: operations, result: stableResult })
  return stableResult
}

let previousWalletWindowsInputs:
  | {
      panelShow: boolean
      panelNav: CanonicalState['windows']['panel']['nav']
    }
  | undefined
let previousWalletWindows: MainTrayProjection['windows'] | undefined

function projectWalletWindows(windows: CanonicalState['windows']): MainTrayProjection['windows'] {
  const inputs = {
    panelShow: windows.panel.show,
    panelNav: windows.panel.nav
  }
  if (
    previousWalletWindowsInputs &&
    sameTopLevelReferences(previousWalletWindowsInputs, inputs) &&
    previousWalletWindows
  ) {
    return previousWalletWindows
  }

  const navigation = (entries: CanonicalState['windows']['panel']['nav']): WalletPanelNavigationEntry[] =>
    entries.flatMap((entry) => {
      const result = WalletPanelNavigationEntrySchema.safeParse(entry)
      return result.success ? [result.data] : []
    })

  previousWalletWindowsInputs = inputs
  previousWalletWindows = {
    panel: { show: inputs.panelShow, nav: navigation(inputs.panelNav) }
  }
  return previousWalletWindows
}

let previousWalletViewInput: CanonicalState['view'] | undefined
let previousWalletView: MainTrayProjection['view'] | undefined

function projectWalletView(view: CanonicalState['view']): MainTrayProjection['view'] {
  if (
    previousWalletViewInput?.notify === view.notify &&
    previousWalletViewInput.notifyData === view.notifyData &&
    previousWalletViewInput.notifications === view.notifications &&
    previousWalletViewInput.badge === view.badge &&
    previousWalletView
  ) {
    return previousWalletView
  }

  previousWalletViewInput = view
  const notifications = Object.fromEntries(
    Object.entries(view.notifications).flatMap(([id, notification]) => {
      const result = WalletStatusNotificationSchema.safeParse(notification)
      return result.success ? [[id, result.data]] : []
    })
  )
  previousWalletView = {
    notify: view.notify,
    notifyData: view.notifyData,
    notifications,
    badge: view.badge
  }
  return previousWalletView
}

let previousWalletSelectedInput: CanonicalState['selected'] | undefined
let previousWalletSelected: MainTrayProjection['selected'] | undefined

function projectWalletSelected(selected: CanonicalState['selected']): MainTrayProjection['selected'] {
  if (
    previousWalletSelectedInput?.minimized === selected.minimized &&
    previousWalletSelectedInput.open === selected.open &&
    previousWalletSelected
  ) {
    return previousWalletSelected
  }

  previousWalletSelectedInput = selected
  previousWalletSelected = {
    minimized: selected.minimized,
    open: selected.open
  }
  return previousWalletSelected
}

type ProjectedTrayInput = Omit<CanonicalState['tray'], 'homeCommand'> & { homeCommand: unknown }
let previousWalletTrayInput: ProjectedTrayInput | undefined
let previousWalletTray: MainTrayProjection['tray'] | undefined

function projectWalletTray(tray: CanonicalState['tray']): MainTrayProjection['tray'] {
  const input: ProjectedTrayInput = tray
  if (
    previousWalletTrayInput?.open === input.open &&
    previousWalletTrayInput.initial === input.initial &&
    previousWalletTrayInput.homeCommand === input.homeCommand &&
    previousWalletTray
  ) {
    return previousWalletTray
  }

  previousWalletTrayInput = input
  const homeCommand = WalletHomeCommandSchema.safeParse(input.homeCommand)
  previousWalletTray = {
    open: tray.open,
    initial: tray.initial,
    homeCommand: homeCommand.success ? homeCommand.data : null
  }
  return previousWalletTray
}

let previousWalletProfileInputs:
  | Pick<
      CanonicalMain,
      | 'profiles'
      | 'profileOrder'
      | 'accounts'
      | 'accountOrder'
      | 'balances'
      | 'assetRates'
      | 'chains'
      | 'chainsMeta'
      | 'tokens'
    >
  | undefined
let previousWalletProfiles: MainTrayProjection['profiles'] | undefined
const walletProfileBalanceSelectors = new Map<string, ReturnType<typeof createBalanceSummarySelector>>()

function projectWalletProfiles(main: CanonicalMain): MainTrayProjection['profiles'] {
  const inputs = {
    profiles: main.profiles,
    profileOrder: main.profileOrder,
    accounts: main.accounts,
    accountOrder: main.accountOrder,
    balances: main.balances,
    assetRates: main.assetRates,
    chains: main.chains,
    chainsMeta: main.chainsMeta,
    tokens: main.tokens
  }
  if (
    previousWalletProfileInputs &&
    sameTopLevelReferences(previousWalletProfileInputs, inputs) &&
    previousWalletProfiles
  ) {
    return previousWalletProfiles
  }

  previousWalletProfileInputs = inputs
  const profiles: MainTrayProjection['profiles'] = []
  main.profileOrder.forEach((profileId) => {
    const profilesById = main.profiles as Record<string, (typeof main.profiles)[string] | undefined>
    const profile = profilesById[profileId]
    if (!profile) {
      return
    }

    const accountIds = getProfileAccountIds(main, profileId)
    const accountAddresses = accountIds.flatMap((id) => {
      const accountsById = main.accounts as Record<string, (typeof main.accounts)[string] | undefined>
      const address = accountsById[id]?.address
      return address ? [address] : []
    })
    const cachedAddresses = accountAddresses.filter((address) =>
      Object.prototype.hasOwnProperty.call(main.balances, address)
    )
    if (cachedAddresses.length === 0) {
      profiles.push({
        id: profile.id,
        name: profile.name,
        accountCount: accountIds.length,
        cachedValue: { state: 'missing' }
      })
      return
    }

    let selectBalanceSummaries = walletProfileBalanceSelectors.get(profileId)
    if (!selectBalanceSummaries) {
      selectBalanceSummaries = createBalanceSummarySelector()
      walletProfileBalanceSelectors.set(profileId, selectBalanceSummaries)
    }
    const balancesByAddress = main.balances as Record<string, (typeof main.balances)[string] | undefined>
    const summaries = selectBalanceSummaries({
      rawBalances: cachedAddresses.flatMap((address) => balancesByAddress[address] ?? []),
      assetRates: main.assetRates,
      chains: main.chains.ethereum,
      chainsMeta: main.chainsMeta.ethereum,
      tokens: main.tokens,
      cacheKey: profileId
    })
    const priced = summaries.filter((balance) => balance.hasPrice)
    const cachedValue =
      summaries.length > 0 && priced.length === 0
        ? ({ state: 'unpriced' } as const)
        : ({
            state: 'priced',
            value: priced.reduce((total, balance) => total + balance.totalValue, 0)
          } as const)

    profiles.push({ id: profile.id, name: profile.name, accountCount: accountIds.length, cachedValue })
  })
  const unchanged =
    previousWalletProfiles?.length === profiles.length &&
    profiles.every((profile, index) => {
      const previous = previousWalletProfiles?.[index]
      return (
        previous?.id === profile.id &&
        previous.name === profile.name &&
        previous.accountCount === profile.accountCount &&
        previous.cachedValue.state === profile.cachedValue.state &&
        (profile.cachedValue.state !== 'priced' ||
          (previous.cachedValue.state === 'priced' &&
            previous.cachedValue.value === profile.cachedValue.value))
      )
    })
  if (!unchanged) {
    previousWalletProfiles = profiles
  }
  return previousWalletProfiles!
}

let previousWalletAccountsInput: CanonicalMain['accounts'] | undefined
let previousWalletAccountOrderInput: CanonicalMain['accountOrder'] | undefined
let previousWalletSignersInput: CanonicalMain['signers'] | undefined
let previousWalletAppLockInput: CanonicalMain['appLock'] | undefined
let previousWalletCurrentProfile = ''
let previousWalletAccounts: MainTrayProjection['accounts'] | undefined
let previousWalletAccountOrder: MainTrayProjection['accountOrder'] | undefined

function projectWalletAccounts(main: CanonicalMain) {
  if (
    main.accounts === previousWalletAccountsInput &&
    main.accountOrder === previousWalletAccountOrderInput &&
    main.signers === previousWalletSignersInput &&
    main.appLock === previousWalletAppLockInput &&
    main.currentProfile === previousWalletCurrentProfile &&
    previousWalletAccounts &&
    previousWalletAccountOrder
  ) {
    return { accounts: previousWalletAccounts, accountOrder: previousWalletAccountOrder }
  }

  const accountOrder = getProfileAccountIds(main, main.currentProfile)
  previousWalletAccountsInput = main.accounts
  previousWalletAccountOrderInput = main.accountOrder
  previousWalletSignersInput = main.signers
  previousWalletAppLockInput = main.appLock
  previousWalletCurrentProfile = main.currentProfile
  previousWalletAccountOrder = accountOrder
  const profileAccounts = accountOrder.map((id) => main.accounts[id])
  previousWalletAccounts = Object.fromEntries(
    profileAccounts.map((account) => {
      let requests = account.requests
      for (const [requestId, value] of Object.entries(account.requests)) {
        const request = value as SignatureRequest | TransactionRequest
        if (isSignatureRequest(request) && Number.isSafeInteger(request.chainId)) {
          if (requests === account.requests) {
            requests = { ...account.requests }
          }
          requests[requestId] = {
            ...request,
            dappOrigin:
              request.type === 'sign' && request.authorization?.requestSource.kind === 'rpc'
                ? request.authorization.requestSource.dappOrigin
                : undefined,
            signingCapability: deriveSigningCapability(
              request,
              profileAccounts,
              main.signers,
              main.appLock,
              main.currentProfile
            )
          }
          continue
        }
        if (!isTransactionRequest(request) || !request.safeTxHash) {
          continue
        }
        const chainId = Number.parseInt(request.data.chainId, 16)
        const deployment = account.safe?.[String(chainId)]
        const proposal = deployment?.pending?.find(
          ({ safeTxHash }) => safeTxHash.toLowerCase() === request.safeTxHash!.toLowerCase()
        )
        if (!deployment || !proposal) {
          continue
        }
        const confirmations = [
          ...new Set([
            ...proposal.confirmations,
            ...(proposal.local?.confirmations.map(({ owner }) => owner) ?? [])
          ])
        ]
        const execution = proposal.local?.execution
        const configuredOwners = new Set(deployment.configuration.owners.map((owner) => owner.toLowerCase()))
        const executableConfirmations =
          proposal.local?.confirmations.filter(
            ({ owner, signature }) =>
              configuredOwners.has(owner.toLowerCase()) &&
              verifySafeConfirmation(proposal.safeTxHash, owner, signature)
          ).length ?? 0
        const progressStatus = (() => {
          if (execution?.status === 'submitted') {
            return 'submitted' as const
          }
          if (execution?.status === 'failed' || execution?.status === 'cancelled') {
            return 'failed' as const
          }
          if (execution?.status === 'preparing') {
            return 'preparing' as const
          }
          if (execution?.status === 'executing') {
            return 'executing' as const
          }
          if (
            execution?.status === 'ready' ||
            executableConfirmations >= deployment.configuration.threshold
          ) {
            return 'ready' as const
          }
          return 'collecting' as const
        })()
        if (requests === account.requests) {
          requests = { ...account.requests }
        }
        requests[requestId] = {
          ...request,
          safeTransactionProgress: {
            status: progressStatus,
            chainId,
            threshold: deployment.configuration.threshold,
            confirmations,
            publication: proposal.local?.publication.status ?? 'published',
            ownerCandidates: safeOwnerCandidates(
              account,
              chainId,
              profileAccounts,
              main.signers,
              main.appLock
            ),
            executorCandidates: safeExecutorCandidates(account, profileAccounts, main.signers, main.appLock)
          },
          safeExecution: execution
            ? {
                ...(execution.executorId ? { executorId: execution.executorId } : {}),
                ...(execution.transaction ? { reviewedTransaction: execution.transaction } : {}),
                ...(execution.transactionHash && execution.executorId
                  ? {
                      submitted: {
                        outerTxHash: execution.transactionHash,
                        executorId: execution.executorId
                      }
                    }
                  : {})
              }
            : undefined
        }
      }
      if (account.safe === undefined && requests === account.requests) {
        return [account.id, account]
      }
      return [
        account.id,
        {
          ...account,
          requests,
          ...(account.safe === undefined
            ? {}
            : {
                safeOwners: deriveSafeOwners(account, profileAccounts, main.signers, main.appLock),
                safeExecutors: deriveSafeExecutors(account, profileAccounts, main.signers, main.appLock)
              })
        }
      ]
    })
  ) as MainTrayProjection['accounts']
  return { accounts: previousWalletAccounts, accountOrder }
}

type AddressNamesInput = Pick<
  CanonicalMain,
  'accounts' | 'addressBook' | 'currentProfile' | 'showLocalNameWithENS'
>
let previousAddressNamesInput: AddressNamesInput | undefined
let previousAddressNames: MainTrayProjection['addressNames'] | undefined

// The one place a tray learns which name the active profile gives an address.
export function projectAddressNames(main: AddressNamesInput): MainTrayProjection['addressNames'] {
  const input: AddressNamesInput = {
    accounts: main.accounts,
    addressBook: main.addressBook,
    currentProfile: main.currentProfile,
    showLocalNameWithENS: main.showLocalNameWithENS
  }
  if (sameTopLevelReferences(previousAddressNamesInput, input)) {
    return previousAddressNames!
  }

  const addressNames: MainTrayProjection['addressNames'] = {}
  for (const [address, name] of Object.entries(main.addressBook[main.currentProfile] ?? {})) {
    addressNames[address] = { name, source: 'address-book' }
  }
  for (const account of Object.values(main.accounts)) {
    const name = accountDisplayName(account, main.showLocalNameWithENS)
    if (account.profileId === main.currentProfile && name) {
      const accountType = accountDisplayType(account)
      addressNames[account.address.toLowerCase()] = {
        name,
        source: 'account',
        ...(accountType ? { accountType } : {})
      }
    }
  }

  previousAddressNamesInput = input
  previousAddressNames = addressNames
  return addressNames
}

export function projectWalletState(
  state: CanonicalState,
  audience?: TrayProjectionAudience
): MainTrayProjection {
  const { main } = state
  const { accounts, accountOrder } = projectWalletAccounts(main)
  const projection: MainTrayProjection = {
    accounts,
    accountOrder,
    addressNames: projectAddressNames(main),
    activity: main.activity,
    appLock: main.appLock,
    autoDiscoverTokens: main.autoDiscoverTokens,
    autohide: main.autohide,
    torEnabled: main.torEnabled,
    tor: main.tor,
    balances: main.balances,
    biometricUnlock: main.biometricUnlock,
    currentAccount: main.currentAccount,
    currentProfile: main.currentProfile,
    extensionAccess: main.extensionAccess,
    instanceId: main.instanceId,
    knownExtensions: main.knownExtensions,
    latticeSettings: main.latticeSettings,
    launch: main.launch,
    ledger: main.ledger,
    menubarGasPrice: main.menubarGasPrice,
    mute: main.mute,
    chains: main.chains,
    chainsMeta: main.chainsMeta,
    operations: projectOperations(state.operations, audience),
    orders: projectOrders(main.orders),
    origins: main.origins,
    accountAccessGrants: main.accountAccessGrants,
    portfolioApiKeyConfigured: main.portfolioApiKey.trim().length > 0,
    portfolioProvider: main.portfolioProvider,
    profiles: projectWalletProfiles(main),
    assetRates: main.assetRates,
    reveal: main.reveal,
    runtime: main.runtime,
    shortcuts: main.shortcuts,
    showLocalNameWithENS: main.showLocalNameWithENS,
    showTestnets: main.showTestnets,
    signers: main.signers,
    tokens: main.tokens,
    trezor: main.trezor,
    windows: projectWalletWindows(state.windows),
    view: projectWalletView(state.view),
    tray: projectWalletTray(state.tray),
    selected: projectWalletSelected(state.selected),
    platform: state.platform
  }

  if (sameTopLevelReferences(previousWalletProjection, projection)) {
    return previousWalletProjection!
  }
  previousWalletProjection = projection
  return projection
}

let previousSideTrayAccountsInput: CanonicalMain['accounts'] | undefined
let previousSideTrayAccountOrderInput: CanonicalMain['accountOrder'] | undefined
let previousSideTrayCurrentProfile = ''
let previousSideTrayAccounts: SideTrayProjection['accounts'] | undefined
let previousSideTrayAccountOrder: SideTrayProjection['accountOrder'] | undefined

function projectSideTrayAccounts(main: CanonicalMain) {
  if (
    main.accounts === previousSideTrayAccountsInput &&
    main.accountOrder === previousSideTrayAccountOrderInput &&
    main.currentProfile === previousSideTrayCurrentProfile &&
    previousSideTrayAccounts &&
    previousSideTrayAccountOrder
  ) {
    return { accounts: previousSideTrayAccounts, accountOrder: previousSideTrayAccountOrder }
  }

  const accountOrder = getProfileAccountIds(main, main.currentProfile)
  previousSideTrayAccountsInput = main.accounts
  previousSideTrayAccountOrderInput = main.accountOrder
  previousSideTrayCurrentProfile = main.currentProfile
  previousSideTrayAccountOrder = accountOrder
  previousSideTrayAccounts = Object.fromEntries(
    accountOrder.map((id) => {
      const account = main.accounts[id]
      return [
        id,
        {
          id: account.id,
          address: account.address,
          name: account.name,
          lastSignerType: account.lastSignerType,
          accountType: accountDisplayType(account),
          ...(account.ensName ? { ensName: account.ensName } : {})
        }
      ]
    })
  )
  return { accounts: previousSideTrayAccounts, accountOrder }
}

let previousSideTrayChainsInput: CanonicalMain['chains'] | undefined
let previousSideTrayChains: SideTrayProjection['chains'] | undefined

function projectSideTrayChains(chains: CanonicalMain['chains']): SideTrayProjection['chains'] {
  if (chains === previousSideTrayChainsInput && previousSideTrayChains) {
    return previousSideTrayChains
  }

  const ethereum = Object.fromEntries(
    Object.entries(chains.ethereum)
      .filter(([, chain]) => chain.on)
      .map(([chainId, chain]) => [
        chainId,
        {
          id: chain.id,
          name: chain.name,
          on: chain.on,
          layer: chain.layer,
          isTestnet: chain.isTestnet,
          explorer: chain.explorer
        }
      ])
  )

  previousSideTrayChainsInput = chains
  previousSideTrayChains = { ethereum }
  return previousSideTrayChains
}

let previousSideTrayChainMetadataInput: CanonicalMain['chainsMeta'] | undefined
let previousSideTrayChainMetadataChains: SideTrayProjection['chains'] | undefined
let previousSideTrayChainMetadata: SideTrayProjection['chainsMeta'] | undefined

function projectSideTrayChainMetadata(
  metadata: CanonicalMain['chainsMeta'],
  chains: SideTrayProjection['chains']
): SideTrayProjection['chainsMeta'] {
  if (
    metadata === previousSideTrayChainMetadataInput &&
    chains === previousSideTrayChainMetadataChains &&
    previousSideTrayChainMetadata
  ) {
    return previousSideTrayChainMetadata
  }

  const ethereum = Object.fromEntries(
    Object.keys(chains.ethereum).flatMap((chainId) => {
      const metadataByChain = metadata.ethereum as Record<
        number,
        (typeof metadata.ethereum)[number] | undefined
      >
      const chainMetadata = metadataByChain[Number(chainId)]
      if (!chainMetadata) {
        return []
      }

      return [
        [
          chainId,
          {
            image: chainMetadata.image,
            primaryColor: chainMetadata.primaryColor,
            nativeCurrency: chainMetadata.nativeCurrency
          }
        ]
      ]
    })
  )

  previousSideTrayChainMetadataInput = metadata
  previousSideTrayChainMetadataChains = chains
  previousSideTrayChainMetadata = { ethereum }
  return previousSideTrayChainMetadata
}

let previousSideTrayBalancesInput: CanonicalMain['balances'] | undefined
let previousSideTrayBalancesAccount = ''
let previousSideTrayBalancesAccounts: SideTrayProjection['accounts'] | undefined
let previousSideTrayBalances: SideTrayProjection['balances'] | undefined

function projectSideTrayBalances(
  balances: CanonicalMain['balances'],
  currentAccount: string,
  accounts: SideTrayProjection['accounts']
): SideTrayProjection['balances'] {
  if (
    balances === previousSideTrayBalancesInput &&
    currentAccount === previousSideTrayBalancesAccount &&
    accounts === previousSideTrayBalancesAccounts &&
    previousSideTrayBalances
  ) {
    return previousSideTrayBalances
  }

  const accountsById = accounts as Record<string, (typeof accounts)[string] | undefined>
  const balancesByAddress = balances as Record<string, (typeof balances)[string] | undefined>
  const currentAddress = accountsById[currentAccount]?.address ?? ''
  previousSideTrayBalancesInput = balances
  previousSideTrayBalancesAccount = currentAccount
  previousSideTrayBalancesAccounts = accounts
  previousSideTrayBalances = currentAddress
    ? { [currentAddress]: balancesByAddress[currentAddress] ?? [] }
    : {}
  return previousSideTrayBalances
}

let previousSideTrayActivityInput: CanonicalMain['activity'] | undefined
let previousSideTrayActivityAccount = ''
let previousSideTrayActivity: SideTrayProjection['activity'] | undefined

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {}
}

function projectSideTrayActivity(
  activity: CanonicalMain['activity'],
  account: string
): SideTrayProjection['activity'] {
  if (
    activity === previousSideTrayActivityInput &&
    account === previousSideTrayActivityAccount &&
    previousSideTrayActivity
  ) {
    return previousSideTrayActivity
  }

  const normalizedAccount = account.toLowerCase()
  previousSideTrayActivityInput = activity
  previousSideTrayActivityAccount = account
  previousSideTrayActivity = Object.fromEntries(
    Object.entries(activity).flatMap(([activityId, record]) => {
      const sender = String(record.account ?? record.address ?? '').toLowerCase()
      if (!normalizedAccount || sender !== normalizedAccount) {
        return []
      }

      const rawData = objectValue(record.data)
      const data = {
        ...(typeof rawData.from === 'string' ? { from: rawData.from } : {}),
        ...(typeof rawData.to === 'string' ? { to: rawData.to } : {}),
        ...(typeof rawData.data === 'string' ? { data: rawData.data } : {})
      }
      const rawActions = Array.isArray(record.recognizedActions) ? record.recognizedActions : []
      const recognizedActions = rawActions.flatMap((value) => {
        const action = objectValue(value)
        if (action.id !== 'erc20:transfer') {
          return []
        }

        const actionData = objectValue(action.data)
        const recipient = objectValue(actionData.recipient)
        if (typeof recipient.address !== 'string') {
          return []
        }

        return [
          {
            id: 'erc20:transfer',
            data: { recipient: { address: recipient.address } }
          }
        ]
      })

      return [
        [
          activityId,
          {
            id: record.id,
            account: record.account,
            address: record.address,
            status: record.status,
            ...(Object.keys(data).length ? { data } : {}),
            ...(recognizedActions.length ? { recognizedActions } : {})
          }
        ]
      ]
    })
  )

  return previousSideTrayActivity
}

let previousSideTrayProjection: SideTrayProjection | undefined
let previousSideTrayTokensInput: CanonicalMain['tokens'] | undefined
let previousSideTrayTokensAccount = ''
let previousSideTrayTokens: SideTrayProjection['tokens'] | undefined

function projectSideTrayTokens(
  tokens: CanonicalMain['tokens'],
  account: string
): SideTrayProjection['tokens'] {
  if (
    tokens === previousSideTrayTokensInput &&
    account === previousSideTrayTokensAccount &&
    previousSideTrayTokens
  ) {
    return previousSideTrayTokens
  }

  const accountTokenIds = tokens.accountTokenIds as Record<
    string,
    (typeof tokens.accountTokenIds)[string] | undefined
  >
  const tokensById = tokens.byId as Record<string, (typeof tokens.byId)[string] | undefined>
  const accountIds = accountTokenIds[account] ?? []
  const visibleIds = new Set([
    ...accountIds,
    ...Object.entries(tokens.byId)
      .filter(([, token]) => token.custom || token.curated)
      .map(([tokenId]) => tokenId)
  ])

  previousSideTrayTokensInput = tokens
  previousSideTrayTokensAccount = account
  previousSideTrayTokens = {
    byId: Object.fromEntries(
      [...visibleIds].flatMap((tokenId) => (tokensById[tokenId] ? [[tokenId, tokensById[tokenId]]] : []))
    ),
    accountTokenIds: account ? { [account]: accountIds } : {}
  }
  return previousSideTrayTokens
}

export function projectSideTrayState(
  state: CanonicalState,
  audience?: TrayProjectionAudience
): SideTrayProjection {
  const { main } = state
  const { accounts, accountOrder } = projectSideTrayAccounts(main)
  const chains = projectSideTrayChains(main.chains)
  const currentAddress = accounts[main.currentAccount]?.address || ''
  const projection: SideTrayProjection = {
    accounts,
    accountOrder,
    addressNames: projectAddressNames(main),
    activity: projectSideTrayActivity(main.activity, currentAddress),
    balances: projectSideTrayBalances(main.balances, main.currentAccount, accounts),
    currentAccount: main.currentAccount,
    operations: projectOperations(state.operations, audience),
    orders: projectOrders(main.orders, currentAddress),
    chains,
    chainsMeta: projectSideTrayChainMetadata(main.chainsMeta, chains),
    assetRates: main.assetRates,
    tokens: projectSideTrayTokens(main.tokens, currentAddress),
    runtime: main.runtime
  }

  if (sameTopLevelReferences(previousSideTrayProjection, projection)) {
    return previousSideTrayProjection!
  }
  previousSideTrayProjection = projection
  return projection
}

export function projectTrayState(state: CanonicalState, audience: TrayProjectionAudience) {
  return audience.clientType === 'side-tray'
    ? projectSideTrayState(state, audience)
    : projectWalletState(state, audience)
}
