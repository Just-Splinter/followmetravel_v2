/** Images bundled by Metro resolve to an asset id. */
declare module '*.png' {
  const asset: number;
  export default asset;
}
