import { QueryClient, useQuery } from '@tanstack/react-query'
import { toast } from './store'

export class ApiError extends Error {}

async function request<T>(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const form = body instanceof FormData
  const answer = await fetch(`/api/${path}`, {
    method, signal,
    headers: { ...(method === 'GET' ? {} : { 'X-KRPMK': '1' }), ...(body && !form ? { 'Content-Type': 'application/json' } : {}) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  const parsed = await answer.json().catch(() => null)
  if (!answer.ok) {
    const detail = parsed?.detail
    throw new ApiError(typeof detail === 'string' ? detail : Array.isArray(detail) ? detail.map((d) => d.msg).join('. ') : `The server answered ${answer.status}`)
  }
  return parsed as T
}

export const get = <T,>(path: string, signal?: AbortSignal) => request<T>('GET', path, undefined, signal)
export const post = <T,>(path: string, body?: unknown) => request<T>('POST', path, body)
export const put = <T,>(path: string, body?: unknown) => request<T>('PUT', path, body)
export const patch = <T,>(path: string, body?: unknown) => request<T>('PATCH', path, body)
export const remove = <T,>(path: string) => request<T>('DELETE', path)

export const queries = new QueryClient({
  defaultOptions: { queries: { staleTime: 60_000, refetchOnWindowFocus: false, retry: 1 } },
})

/** Read an address and keep the answer; the address is the key. */
export function useGet<T>(path: string | null, options: { staleTime?: number; keep?: boolean; every?: number } = {}) {
  return useQuery<T>({
    queryKey: [path], enabled: path !== null, queryFn: ({ signal }) => get<T>(path!, signal), staleTime: options.staleTime ?? 60_000, refetchInterval: options.every ?? false,
    placeholderData: options.keep ? (previous) => previous : undefined,
  })
}

export const entityPath = (id: string) => `entity/${encodeURIComponent(id).replaceAll('%2F', '/')}`

// Which answers a source's new data makes old.
const AFFECTS: Record<string, string[]> = {
  usgs: ['layer/quake'], eonet: ['layer/natural'], 'radio-browser': ['layer/station', 'stations'],
  archive: ['layer/', 'bands', 'signals', 'spectrum', 'timemachine'],
}

/** Follow the server's events, so nothing here has to ask over and over. */
export function followEvents(onSatellites: () => void) {
  const stream = new EventSource('/api/events')
  stream.onmessage = (message) => {
    const event = JSON.parse(message.data) as { source: string; state: string; title?: string }
    if (event.state === 'alarm') return toast(event.title!)
    const stale = ['status', 'sources', ...(event.state === 'done' ? ['feed', 'cyber', 'collections', 'country', ...(AFFECTS[event.source] ?? [])] : [])]
    if (event.source.startsWith('place:')) stale.splice(0, stale.length, 'places')
    if (event.source.startsWith('user-')) stale.push('layer/item')
    void queries.invalidateQueries({ predicate: (q) => stale.some((s) => String(q.queryKey[0]).startsWith(s)) })
    if (event.state === 'done' && /^(celestrak|satnogs)/.test(event.source)) onSatellites()
  }
  return () => stream.close()
}
