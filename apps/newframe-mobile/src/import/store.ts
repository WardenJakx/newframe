import type { PhoneExport } from '@newframe/schema/phoneExport'
import { create } from 'zustand'

/** What the import has read so far: the scanned code, then what it opened to. Nothing is kept after the import. */
export const useImport = create<{ data?: string; payload?: PhoneExport }>(() => ({}))
