// The host keys albums by device and remote folder, not the display name.
// The parent is an independent preference: toggling it never rewrites children.
export const PHONE_ROOT = 'phone:*'
export const phoneKey = (id: string) => 'phone:' + id.toLowerCase()
export function phoneMuted(paths: ReadonlySet<string>, id?: string) {
  return !!id && paths.size > 0 && (paths.has(PHONE_ROOT) || paths.has(phoneKey(id)))
}
