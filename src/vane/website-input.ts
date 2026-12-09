// SITE-002: the app's add-site and settings forms take a website as a person types it ("justevery.com",
// "https://justevery.com/"), not only as a canonical origin. A new site also counts its www (or bare) twin
// unless the person listed extra origins. The command API keeps the strict canonical-origin contract.
const lines = (value: unknown) => Array.isArray(value) ? value.map(String) : String(value ?? '').split(/[\n,]/).map(x => x.trim()).filter(Boolean)

export function websiteOrigin(value: unknown): unknown {
  if (typeof value !== 'string' || !value.trim()) return value
  const text = value.trim()
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.origin : text
  } catch { return text }
}

function twin(origin: unknown): string | null {
  if (typeof origin !== 'string' || !URL.canParse(origin)) return null
  const url = new URL(origin), host = url.hostname
  if (!host.includes('.') || /^[\d.]+$/.test(host) || host.startsWith('[')) return null
  const other = host.startsWith('www.') ? host.slice(4) : `www.${host}`
  return other.includes('.') ? `${url.protocol}//${other}${url.port ? `:${url.port}` : ''}` : null
}

export function typedSite(p: any, isNew: boolean): any {
  const origin = websiteOrigin(p.origin), origins = lines(p.origins).map(websiteOrigin)
  const named = String(p.name ?? '').trim() || (isNew && typeof origin === 'string' && URL.canParse(origin) ? new URL(origin).hostname : '')
  const pair = isNew && !origins.length ? twin(origin) : null
  return { ...p, name: named, origin, origins: pair ? [pair] : origins }
}
