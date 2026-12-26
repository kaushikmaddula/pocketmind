/**
 * Apple's on-device model (Foundation Models, iOS 26+, Apple Intelligence on). Free, private, offline — use it for
 * small jobs: chat titles, quick rewrites, short answers while offline. Always check availability first and fall
 * back to the Brain; the model is small (~3B) and not for deep questions.
 */
import { native } from './bridge'
import type { OnDeviceAvailability, OnDeviceOptions } from './types'

export function onDeviceAvailability(): OnDeviceAvailability {
  if (!native) return { available: false, reason: 'not_ios' }
  return native.onDeviceAvailability()
}

export function isOnDeviceModelAvailable(): boolean {
  return onDeviceAvailability().available
}

export async function generateOnDevice(prompt: string, options: OnDeviceOptions = {}): Promise<string> {
  if (!native) throw new Error('The on-device model is only available on iPhone.')
  return native.onDeviceGenerate(prompt, options)
}

let counter = 0

/**
 * Stream an answer. `onText` receives the full text so far (not a delta). Returns a handle to cancel; `done`
 * resolves with the final text or rejects with the native error.
 */
export function streamOnDevice(
  prompt: string,
  options: OnDeviceOptions,
  onText: (text: string) => void,
): { done: Promise<string>; cancel: () => void } {
  const module = native
  if (!module) {
    return { done: Promise.reject(new Error('The on-device model is only available on iPhone.')), cancel: () => {} }
  }
  const requestId = `od-${Date.now()}-${counter++}`
  let subscription: { remove: () => void } | undefined
  let cancelRun: () => void = () => {}
  const done = new Promise<string>((resolve, reject) => {
    cancelRun = () => reject(new Error('Stopped'))
    subscription = module.addListener('onDeviceModelText', (event) => {
      if (event.requestId !== requestId) return
      if (event.error) {
        subscription?.remove()
        reject(new Error(event.error))
        return
      }
      onText(event.text)
      if (event.done) {
        subscription?.remove()
        resolve(event.text)
      }
    })
    module.onDeviceStream(requestId, prompt, options)
  })
  return {
    done,
    cancel: () => {
      cancelRun()
      module.onDeviceCancel(requestId)
      subscription?.remove()
    },
  }
}

/** A 3–6 word chat title, on device. Returns null when the model isn't available or fails. */
export async function onDeviceTitle(firstMessage: string): Promise<string | null> {
  if (!isOnDeviceModelAvailable()) return null
  try {
    const title = await generateOnDevice(firstMessage.slice(0, 2000), {
      instructions: 'Write a 3 to 6 word title for this chat. Reply with the title only, no quotes or punctuation at the end.',
      temperature: 0.2,
      maxTokens: 20,
    })
    return title.replace(/^["'\s]+|["'.\s]+$/g, '').slice(0, 80) || null
  } catch {
    return null
  }
}
