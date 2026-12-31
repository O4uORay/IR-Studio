import { memo } from 'react'
import { AudioLines, FileImage, Film } from 'lucide-react'
import type { Asset } from '../../../types'
import { AdaptiveCardImage } from '../AdaptiveCardImage'

export const alpha = (a:Asset) => a.kind==='image' && /^\.(png|webp|avif|gif)$/i.test(a.extension)
export const WallThumbnail = memo(AdaptiveCardImage)
export const fallbackIcon = {image:<FileImage size={26}/>,audio:<span className="ir-pw-sleeve"><AudioLines size={28}/></span>,video:<span className="ir-pw-sleeve ir-pw-poster"><Film size={28}/></span>}
