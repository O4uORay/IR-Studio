// Counts include all pages, but never include children excluded by the folder toggle.
export function countSelected(eligible:readonly number[],excluded:ReadonlySet<number>) {
  if(!excluded.size)return eligible.length
  let count=0
  for(const index of eligible)if(!excluded.has(index))count++
  return count
}
