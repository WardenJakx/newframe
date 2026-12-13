// Metro hands an imported image to <Image source> as its asset id.
declare module '*.png' {
  const asset: number
  export default asset
}
