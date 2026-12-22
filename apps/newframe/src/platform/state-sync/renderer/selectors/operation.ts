import type { OperationEntityRef, OperationRecord } from '../../../operations/operation.ts'
import type { MainTrayProjection } from '../../contract/projections.ts'

type OperationState = Pick<MainTrayProjection, 'operations'>

export function selectOperationById(state: OperationState, id: string): OperationRecord | undefined {
  const operations: Record<string, OperationRecord | undefined> = state.operations
  return operations[id]
}

export function selectOperationEntityId(state: OperationState, id: string, type: OperationEntityRef['type']) {
  return selectOperationById(state, id)?.entityRefs?.find((reference) => reference.type === type)?.id
}
