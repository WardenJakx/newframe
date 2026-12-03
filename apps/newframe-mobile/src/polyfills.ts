import { CryptoKey, install } from 'react-native-quick-crypto'

// Native WebCrypto for `@metamask/browser-passworder`, secure randomness for ethers, and the Buffer the shared QR reader needs.
install()
// The passworder checks `instanceof CryptoKey`; Hermes has no such global.
Object.assign(globalThis, { CryptoKey })
