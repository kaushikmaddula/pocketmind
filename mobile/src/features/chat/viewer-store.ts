/**
 * Hand-off for full-screen viewers (artifact, image): the tapped item is kept here so the modal route can
 * show it instantly; the route also accepts ids so deep links work when the item is in a cached chat.
 */
import type { Artifact, Attachment } from '@shared/protocol'
import { create } from 'zustand'

interface ViewerState {
  artifacts: Record<string, Artifact>
  images: Record<string, Attachment>
  putArtifact(a: Artifact): void
  putImage(a: Attachment): void
  /** text for the "Select text" sheet */
  text: string
  putText(t: string): void
}

export const useViewer = create<ViewerState>((set) => ({
  artifacts: {},
  images: {},
  putArtifact: (a) => set((s) => ({ artifacts: { ...s.artifacts, [a.id]: a } })),
  putImage: (a) => set((s) => ({ images: { ...s.images, [a.id]: a } })),
  text: '',
  putText: (text) => set({ text }),
}))
