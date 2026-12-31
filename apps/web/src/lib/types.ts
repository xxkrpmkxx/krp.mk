export type Status = 'observed' | 'calculated' | 'reported' | 'documented' | 'historical' | 'demo'

export interface Transmitter {
  description: string; low: number; high: number | null; mode: string | null; baud: number | null
  status: string; service: string | null; updated: string | null; citation: string | null; unconfirmed: boolean
}

// What a record holds beyond the common fields depends on its kind.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Data = Record<string, any>

export interface Brief {
  id: string; kind: string; title: string; summary: string; status: Status
  country: string | null; lat: number | null; lon: number | null
}

export interface Card extends Brief {
  source: string; url: string | null; precision: string | null; event_time: string | null; published: string | null
  fetched: string; updated: string; confidence: string | null; classification: string; data: Data
  why: string; how: string; score: number; country_name: string | null; anniversary?: string; note?: string; gone?: boolean
}

export interface Provenance { id: string; name: string; license: string; attribution: string; homepage: string; terms_url: string }

export interface Detail extends Card {
  provenance: Provenance[]; source_name: string
  revisions: { at: string; title: string; summary: string }[]
  saved_in: { collection: string; note: string }[]
}

export interface Group { reason: string; items: Brief[] }

export interface LayerItem {
  id: string; title: string; lat: number; lon: number; precision: string | null; country: string | null
  time: string | null; size: number | null; category: string | null; course?: number | null
}

/** What the server says about a layer that moves. */
export interface LiveLayer { kind: string; name: string; id: string | null; needs_key: string | null; key_help: string; homepage: string; has_key: boolean; read: string | null; error: string | null; count: number }

export interface Source {
  id: string; name: string; version: string; type: string; area: string; description: string; coverage: string; homepage: string
  terms_url: string; license: string; attribution: string; urls: string[]; interval: number; classification: string; builtin: boolean
  enabled: boolean; last_attempt: string | null; last_success: string | null; failures: number; error: string | null; records: number
  health: 'ok' | 'off' | 'syncing' | 'failing' | 'stale' | 'waiting'; next_due: number | null; has_key: boolean
}

export interface SystemStatus {
  version: string; time: string; counts: Record<string, number>; statuses: Record<Status, string>; last_sync: string | null
  sources: { active: number; total: number; failing: string[]; syncing: string[]; waiting: number }; hardware: string[]
}

export interface CollectionInfo { id: string; title: string; text: string; count: number; curated: boolean }
