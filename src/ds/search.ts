type SearchEntry = { title: string; meta?: string; badge?: string; keywords?: string }

function normalize(text: string) {
  return text.normalize('NFC').toLowerCase().replace(/['’‘ʼ\x60]/gu, '').replace(/[\s\p{Pd}]+/gu, ' ').trim()
}

export function searchEntries<T extends SearchEntry>(entries: readonly T[], query: string) {
  const raw = query.trim().toLowerCase()
  if (!raw) return entries.slice(0, 24)
  const needle = normalize(raw)
  const ranked = entries.flatMap(entry => {
    const title = entry.title.toLowerCase()
    const text = [title, entry.meta, entry.badge, entry.keywords].join(' ')
    const match = needle ? normalize(text).includes(needle) : text.toLowerCase().includes(raw)
    return match ? [{ entry, rank: title === raw ? 0 : normalize(title) === needle ? 1 : 2 }] : []
  })
  return ranked.sort((a, b) => a.rank - b.rank).slice(0, 32).map(item => item.entry)
}

export function isExactTitle(title: string, query: string) {
  return Boolean(query.trim()) && normalize(title) === normalize(query)
}
