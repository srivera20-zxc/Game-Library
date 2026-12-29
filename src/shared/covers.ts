/** What a cover in the library does under the pointer. */
export const COVER_EFFECTS = { glow: 'Colour glow', sweep: 'Light sweep', tilt: 'Tilt', edge: 'Edge light', off: 'Off' } as const
export type CoverEffect = keyof typeof COVER_EFFECTS

export const COVER_EFFECT_NAMES = Object.keys(COVER_EFFECTS) as CoverEffect[]
export const isCoverEffect = (value: unknown): value is CoverEffect => (COVER_EFFECT_NAMES as unknown[]).includes(value)
