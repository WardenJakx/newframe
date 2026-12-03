import { createQrReceiver } from '@newframe/schema/qrReceiver'

const tooLarge = 'This Rabby export is too large. Select fewer accounts and scan again.'

export const createRabbyQrReceiver = () =>
  createQrReceiver(
    {
      invalidQr: 'This is not a Rabby Mobile Sync QR. In Rabby, choose Sync to mobile.',
      streamTooLarge: 'This QR stream is too large. Select fewer accounts in Rabby and scan again.',
      unreadable: 'Could not read the Rabby QR. Scan it again.',
      tooLarge,
      invalidExport: 'Could not read the Rabby export. Select the accounts in Rabby and scan again.'
    },
    (envelope) => !!envelope && typeof envelope === 'object' && 'vault' in envelope
  )
