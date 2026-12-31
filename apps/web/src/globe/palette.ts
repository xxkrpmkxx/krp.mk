import type { Category, Layer } from '../lib/store'

export const CATEGORY: Record<Category, { name: string; color: string }> = {
  stations: { name: 'Space stations', color: '#ffffff' },
  navigation: { name: 'Navigation', color: '#7cf29a' },
  weather: { name: 'Weather', color: '#5cc8ff' },
  earth: { name: 'Earth observation', color: '#3fd9b8' },
  science: { name: 'Science', color: '#c79bff' },
  amateur: { name: 'Amateur radio', color: '#ffc857' },
  communications: { name: 'Communications', color: '#5b7fa6' },
  other: { name: 'Uncategorised', color: '#7d8b95' },
  debris: { name: 'Debris', color: '#b0705c' },
}

// Colour and shape both, so neither has to be told apart alone.
export const LAYER: Record<Layer, { name: string; color: string; shape: 'ring' | 'triangle' | 'square' | 'diamond' | 'dot' | 'plus' | 'arrow'; note: string }> = {
  place: { name: 'Your places', color: '#ff7fb0', shape: 'ring', note: 'Towns you watch' },
  satellite: { name: 'Satellites', color: '#cfe8ee', shape: 'dot', note: 'Calculated positions' },
  quake: { name: 'Earthquakes', color: '#ff9e5e', shape: 'ring', note: 'Past 7 days, M 2.5+' },
  natural: { name: 'Natural events', color: '#ffc857', shape: 'triangle', note: 'Open events' },
  incident: { name: 'Cyber incidents', color: '#ff6b7a', shape: 'square', note: 'Archive, placed by country' },
  signal: { name: 'Notable signals', color: '#c79bff', shape: 'diamond', note: 'Documented sites' },
  station: { name: 'Radio stations', color: '#7cf29a', shape: 'dot', note: 'Open streams' },
  plane: { name: 'Military aircraft', color: '#ffe08a', shape: 'arrow', note: 'Now, and emergencies anywhere' },
  ship: { name: 'Ships', color: '#6cc7f5', shape: 'arrow', note: 'Now, around towns you watch' },
  train: { name: 'Trains', color: '#c3a6ff', shape: 'arrow', note: 'Now, in Sweden' },
  jamming: { name: 'GPS trouble', color: '#ff5fd2', shape: 'square', note: 'Worked out from aircraft, six regions' },
  outage: { name: 'Internet outages', color: '#ff8a73', shape: 'diamond', note: 'Past 24 hours, by country' },
  fire: { name: 'Fires', color: '#ff6a2b', shape: 'dot', note: 'Heat seen from space, past 24 hours' },
  item: { name: 'Your sources', color: '#5cc8ff', shape: 'plus', note: 'Only on this computer' },
}
