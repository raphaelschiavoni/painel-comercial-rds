type Listener = (evt: string) => void

const g = globalThis as unknown as { __cwbi_bus?: Set<Listener> }
const listeners = (g.__cwbi_bus ??= new Set<Listener>())

export function subscribe(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function publish(evt: string) {
  for (const fn of listeners) {
    try { fn(evt) } catch { /* um assinante morto nao derruba os outros */ }
  }
}
