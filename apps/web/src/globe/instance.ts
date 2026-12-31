// The one globe there is, for the parts of the interface that move its camera.
import type { Globe } from './globe'

let current: Globe | null = null
export const globe = () => current
export const setGlobe = (g: Globe | null) => void (current = g)
