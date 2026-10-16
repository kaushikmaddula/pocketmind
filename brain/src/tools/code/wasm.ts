/**
 * The QuickJS .wasm as a compiled WebAssembly.Module. Workers forbid compiling WASM from bytes at runtime, so it must
 * be imported at build time; Wrangler only applies its CompiledWasm rule to specifiers ending in `.wasm`, and the
 * package's `./wasm` export doesn't, so the file is vendored here. It must match the pinned
 * @jitl/quickjs-wasmfile-release-sync version (a unit test compares the bytes). Imported lazily by run_code.
 */
import quickjsWasm from './quickjs.wasm?module'

export default quickjsWasm
