import 'fake-indexeddb/auto'
import { configure } from '@testing-library/react'

// Real PBKDF2 (PIN tests) and lazy imports can exceed the 1 s default when the whole suite runs in parallel.
configure({ asyncUtilTimeout: 5000 })
