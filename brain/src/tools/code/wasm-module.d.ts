/** Wrangler bundles `*.wasm?module` imports as compiled WebAssembly modules. */
declare module '*.wasm?module' {
  const module: WebAssembly.Module
  export default module
}
