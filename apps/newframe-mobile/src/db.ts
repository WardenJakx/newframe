import { openDatabaseSync, type SQLiteDatabase } from 'expo-sqlite'

import type { Currency } from './currencies.ts'

export type AccountType = 'hot' | 'airgap' | 'watch' | 'safe' | 'ledger' | 'trezor' | 'gridplus'
export type Account = { address: string; name: string; type: AccountType; position: number }
export type Person = { address: string; name: string; currency: Currency | null; chainId: number | null }
export type ActivityRow = {
  id: string
  kind: 'sent' | 'received'
  account: string
  counterparty: string
  amount: string
  currency: Currency
  chainId: number
  note: string
  status: 'sending' | 'sent' | 'failed'
  /** JSON: what was spent and delivered, the Flash order, the transaction. */
  detail: string
  createdAt: number
}

let database: SQLiteDatabase | undefined

/** Everything except keys lives here, on this phone only: accounts, the address book, settings, notes and activity. */
export function db() {
  if (!database) {
    database = openDatabaseSync('newframe.db')
    database.execSync(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS accounts (address TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS people (address TEXT PRIMARY KEY, name TEXT NOT NULL, currency TEXT, chainId INTEGER);
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS activity (id TEXT PRIMARY KEY, kind TEXT NOT NULL, account TEXT NOT NULL, counterparty TEXT NOT NULL,
        amount TEXT NOT NULL, currency TEXT NOT NULL, chainId INTEGER NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
        detail TEXT NOT NULL, createdAt INTEGER NOT NULL);
    `)
  }
  return database
}

export const listAccounts = () => db().getAllSync<Account>('SELECT * FROM accounts ORDER BY position')
export const listPeople = () => db().getAllSync<Person>('SELECT * FROM people ORDER BY name COLLATE NOCASE')
export function savePerson(person: Person) {
  db().runSync(
    'INSERT INTO people (address, name, currency, chainId) VALUES (?, ?, ?, ?) ON CONFLICT(address) DO UPDATE SET name = excluded.name, currency = excluded.currency, chainId = excluded.chainId',
    person.address.toLowerCase(),
    person.name,
    person.currency,
    person.chainId
  )
}

export function removePerson(address: string) {
  db().runSync('DELETE FROM people WHERE address = ?', address.toLowerCase())
}

export function getSetting(key: string) {
  return db().getFirstSync<{ value: string }>('SELECT value FROM settings WHERE key = ?', key)?.value
}

export function setSetting(key: string, value: string) {
  db().runSync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value
  )
}

export function removeSetting(key: string) {
  db().runSync('DELETE FROM settings WHERE key = ?', key)
}

export const listActivity = () =>
  db().getAllSync<ActivityRow>('SELECT * FROM activity ORDER BY createdAt DESC')

export function saveActivity(row: ActivityRow) {
  db().runSync(
    `INSERT INTO activity (id, kind, account, counterparty, amount, currency, chainId, note, status, detail, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET status = excluded.status, amount = excluded.amount, detail = excluded.detail`,
    row.id,
    row.kind,
    row.account.toLowerCase(),
    row.counterparty.toLowerCase(),
    row.amount,
    row.currency,
    row.chainId,
    row.note,
    row.status,
    row.detail,
    row.createdAt
  )
}
