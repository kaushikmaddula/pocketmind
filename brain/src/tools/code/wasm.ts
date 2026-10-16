/**
 * The QuickJS .wasm imported as a compiled WebAssembly.Module. Wrangler bundles `.wasm` imports this way; Workers
 * forbid compiling WASM from bytes at runtime, so this is the only way to load it there. Imported lazily by run_code.
 */
import quickjsWasm from '@jitl/quickjs-wasmfile-release-sync/wasm'

export default quickjsWasm
