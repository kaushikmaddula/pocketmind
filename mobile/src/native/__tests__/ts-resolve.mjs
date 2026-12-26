// Node resolve hook for `node --test`: lets the pure TS modules keep extensionless imports (as Metro/tsc expect).
export async function resolve(specifier, context, next) {
  try {
    return await next(specifier, context)
  } catch (error) {
    if (specifier.startsWith('.') && !/\.[cm]?[jt]sx?$/.test(specifier)) return next(`${specifier}.ts`, context)
    throw error
  }
}
