// Identifiers used alongside the product names, drawn locally without provider artwork.
function accountBadge(label: 'CX' | 'AG' | 'CC', fill: string, ink: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="1" y="1" width="30" height="30" rx="9" fill="${fill}"/>
    <text x="16" y="21" text-anchor="middle" font-family="Segoe UI,Arial,sans-serif" font-weight="700" font-size="14" fill="${ink}">${label}</text>
  </svg>`
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
}
export const logos = {
  codex: accountBadge('CX', '#d6e8ff', '#224568'),
  antigravity: accountBadge('AG', '#dff3e9', '#195346'),
  claude: accountBadge('CC', '#f5dfd2', '#743f2c'),
} as const
