/**
 * The tools module: built-in tools that let the model look things up, read anything, compute and make things.
 * Owns the /v1/library and /v1/artifacts routes and the tools_* tables.
 */
import type { BrainModule, Tool } from '../contracts'
import { ARTIFACT_MIGRATIONS, artifactRoutes, createArtifact, updateArtifact } from './artifacts'
import { runCode } from './code/run-code'
import { convertCurrency } from './currency'
import { generateImage } from './generate-image'
import { libraryRoutes, onLibraryTimer } from './library/routes'
import { LIBRARY_MIGRATIONS } from './library/store'
import { readLibraryItem, searchLibrary } from './library/tools'
import { ATTACHMENT_MIGRATIONS, readAttachment } from './read-attachment'
import { READ_URL_MIGRATIONS } from './read-url'
import { searchChats } from './search-chats'
import { getTime } from './time'
import { weather } from './weather'
import { webFetch } from './web-fetch'
import { webSearch } from './web-search'

/** In the order the model sees them; names match docs/ARCHITECTURE-v2.md. */
export const ALL_TOOLS: Tool[] = [
  webSearch,
  webFetch,
  runCode,
  searchChats,
  searchLibrary,
  readLibraryItem,
  readAttachment,
  generateImage,
  createArtifact,
  updateArtifact,
  weather,
  convertCurrency,
  getTime,
]

export const tools: BrainModule = {
  name: 'tools',
  migrations: [...READ_URL_MIGRATIONS, ...ARTIFACT_MIGRATIONS, ...LIBRARY_MIGRATIONS, ...ATTACHMENT_MIGRATIONS],
  routes: [...libraryRoutes, ...artifactRoutes],
  // availability is filtered by core (ctx.tools() "filtered by availability"); return everything here
  tools: () => ALL_TOOLS,
  async onTimer(key, ctx) {
    if (key.startsWith('library:')) await onLibraryTimer(key, ctx)
  },
}
