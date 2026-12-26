/**
 * Settings the harness contributes. Core owns the model table (routing, helperModel, criticModel) in
 * core/settings.ts; module defaults are merged over core's, so the harness deliberately adds nothing that would
 * override the owner-facing model choices.
 */
import type { BrainSettings } from '../../../shared/protocol'

export const HARNESS_DEFAULT_SETTINGS: Partial<BrainSettings> = {}
