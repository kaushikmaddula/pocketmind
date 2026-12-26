import { create } from 'zustand'

/** Set while the confirm sheet is on screen, so a second action waits its turn. */
export const usePresenting = create<{ presenting: boolean }>(() => ({ presenting: false }))

export function isPresentingDeviceAction(): boolean {
  return usePresenting.getState().presenting
}

export function setPresentingDeviceAction(value: boolean): void {
  usePresenting.setState({ presenting: value })
}
