import { getSignerDisplayType } from '../../../platform/signing/domain/index.ts'

export const accountNS = '114c39e5-cd7d-416f-ab9e-5ab6ab0218ce'

type AccountIdentity = {
  id: string
}

type NamedAccount = AccountIdentity & {
  created: string
  lastSignerType: string
  name: string
}

export function hasAddress(account: AccountIdentity, address = '') {
  return account.id.toLowerCase() === address.toLowerCase()
}

export const isDefaultAccountName = ({ name, lastSignerType }: NamedAccount) =>
  name.toLowerCase() === getDefaultAccountName(lastSignerType)

const getDefaultAccountName = (type: string) => `${getSignerDisplayType(type)} account`
