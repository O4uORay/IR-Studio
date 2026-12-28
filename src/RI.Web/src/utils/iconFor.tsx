import type { ReactNode } from 'react'
import { Box, Film, Folder, Image, Palette, Sparkles, WandSparkles, Workflow } from 'lucide-react'

export function iconFor(name: string, size = 18) {
  const props = { size, strokeWidth: 1.8 }
  const icons: Record<string, ReactNode> = {
    folder: <Folder {...props}/>, bulb: <Sparkles {...props}/>, palette: <Palette {...props}/>, film: <Film {...props}/>,
    image: <Image {...props}/>, workflow: <Workflow {...props}/>, prompt: <WandSparkles {...props}/>, model: <Box {...props}/>
  }
  return icons[name] ?? icons.folder
}