import { z } from 'zod'

export const ADDRESS_BOOK_NAME_MAX_LENGTH = 50
export const AddressBookNameSchema = z.string().trim().min(1).max(ADDRESS_BOOK_NAME_MAX_LENGTH)
export const AddressBookSchema = z.record(z.string().describe('Lowercase address'), AddressBookNameSchema)
