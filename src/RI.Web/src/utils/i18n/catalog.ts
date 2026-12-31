export type Messages = Readonly<Record<string, string>>
export type Domains = Readonly<Record<string, () => Messages>>

// Static imports keep every locale offline. Do not build a dictionary for
// the default source language, or for a locale the user has never opened.
export function createCatalog(domains: Domains) {
  let cached: Messages | undefined
  return (): Messages => {
    if (!cached) {
      const labels: Record<string, string> = Object.create(null)
      for (const load of Object.values(domains)) Object.assign(labels, load())
      cached = labels
    }
    return cached
  }
}
