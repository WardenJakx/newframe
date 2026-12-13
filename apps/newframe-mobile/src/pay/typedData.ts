import { flashObject } from '@newframe/flash/execution'
import { TypedDataEncoder, type TypedDataDomain, type TypedDataField } from 'ethers'

/** Typed data as signed and hashed: its domain, its types without EIP712Domain, its message. */
export function signableTypedData(typedData: unknown) {
  const { domain, types, message } = flashObject(typedData) as {
    domain: TypedDataDomain
    types: Record<string, TypedDataField[]>
    message: Record<string, unknown>
  }
  const { EIP712Domain: _domain, ...signed } = types
  return { domain, types: signed, message }
}

export function typedDataHash(typedData: unknown) {
  const { domain, types, message } = signableTypedData(typedData)
  return TypedDataEncoder.hash(domain, types, message)
}
