import { memo } from 'react'
import type { ThemeDecorIntensity } from './geminiSkins'

interface HearthSceneWidgetProps {
  /** Sidebar-exclusive holly pine wreath, warm fairy string & brushed-brass bell plaque (distinct from empty-state fireplace) */
  variant?: 'sidebar'
  decor: ThemeDecorIntensity
  paused?: boolean
}

/**
 * Sidebar-exclusive Christmas Collector's Plaque for Noel Hearth (UI-01.1):
 * Deliberately distinct from the panoramic fireplace scene in the empty gallery so there is ZERO duplication.
 * Features a carved walnut nameplate, woven spruce & holly garland, glowing warm/ruby fairy string,
 * and twin brushed-brass sleigh bells that gently chime and warm on hover.
 * Automatically collapses to a slim 24px pine-and-brass trim bar on short windows (<= 700px).
 */
export const HearthSceneWidget = memo(function HearthSceneWidget({
  variant = 'sidebar',
  decor,
  paused = false
}: HearthSceneWidgetProps) {
  if (decor === 'off') return null
  const isRich = decor === 'rich'

  return (
    <div
      className={`gm-hearth-scene gm-hearth-scene-${variant} ${isRich ? 'is-rich' : 'is-gentle'} ${paused ? 'is-paused' : ''}`}
      aria-hidden="true"
      data-hearth-scene={variant}
      data-hearth-decor={decor}
    >
      {/* Standard sidebar holly wreath & brass bell ornament plaque */}
      <div className="gm-hearth-wreath-plaque">
        <svg
          className="gm-hearth-svg"
          viewBox="0 0 184 68"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          preserveAspectRatio="xMidYMid meet"
        >
          <defs>
            <radialGradient id="sbWarmWash" cx="50%" cy="46%" r="58%">
              <stop offset="0%" stopColor="#F5A84B" stopOpacity={isRich ? '0.32' : '0.22'} />
              <stop offset="100%" stopColor="#0E1712" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="sbBrass" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#F8DC98" />
              <stop offset="50%" stopColor="#D19F52" />
              <stop offset="100%" stopColor="#8E6327" />
            </linearGradient>
            <linearGradient id="sbWalnut" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#3B2111" />
              <stop offset="50%" stopColor="#5C361E" />
              <stop offset="100%" stopColor="#3B2111" />
            </linearGradient>
          </defs>

          <rect x="0" y="0" width="184" height="68" rx="7" fill="url(#sbWarmWash)" className="gm-wreath-glow" />
          {/* Carved walnut top cornice rail */}
          <rect x="6" y="5" width="172" height="5.5" rx="2.5" fill="url(#sbWalnut)" stroke="url(#sbBrass)" strokeWidth="0.65" />

          {/* Draped spruce boughs extending left & right */}
          <path d="M12 14 Q46 28 92 22 Q138 28 172 14" stroke="#1E4631" strokeWidth="5.2" strokeLinecap="round" fill="none" />
          <path d="M12 14 Q46 26 92 21 Q138 26 172 14" stroke="#34704F" strokeWidth="1.7" strokeLinecap="round" fill="none" />
          {/* Fine pine needles */}
          <path d="M24 18 L18 24 M38 21 L34 28 M54 23 L52 30 M130 23 L132 30 M146 21 L150 28 M160 18 L166 24" stroke="#2D6245" strokeWidth="1.2" strokeLinecap="round" />

          {/* Fairy string lights along the bough */}
          <circle cx="28" cy="20" r="2.2" fill="#FFE08A" className="gm-tree-bulb gm-bulb-a" />
          <circle cx="52" cy="24" r="2.1" fill="#DE4B44" className="gm-tree-bulb gm-bulb-b" />
          <circle cx="132" cy="24" r="2.1" fill="#DE4B44" className="gm-tree-bulb gm-bulb-c" />
          <circle cx="156" cy="20" r="2.2" fill="#FFE08A" className="gm-tree-bulb gm-bulb-a" />

          {/* Center Holly Wreath + Twin Brushed-Brass Bells (gentle chime rock on hover) */}
          <g className="gm-wreath-medallion" transform="translate(92 34)">
            <circle cx="0" cy="0" r="19" stroke="#1E4A32" strokeWidth="6.2" fill="rgba(11,18,14,0.65)" />
            <circle cx="0" cy="0" r="19" stroke="#387754" strokeWidth="1.8" strokeDasharray="4 4" fill="none" />
            {/* Crimson holly berries & gold buds */}
            <circle cx="-13" cy="-11" r="2.1" fill="#D4413C" />
            <circle cx="13" cy="-11" r="2.1" fill="#F2C86E" />
            <circle cx="-14" cy="10" r="2.0" fill="#F2C86E" />
            <circle cx="14" cy="10" r="2.1" fill="#D4413C" />
            <circle cx="0" cy="-18.5" r="2.3" fill="#FFE28F" className="gm-tree-bulb gm-bulb-b" />

            {/* Twin hanging brushed-brass bells */}
            <g className="gm-wreath-bells">
              <path d="M-2 -7 C-7 -4 -10 2 -11 7 H-1 C-1 2 -1 -4 -2 -7 Z" fill="url(#sbBrass)" stroke="#FFF0C4" strokeWidth="0.5" />
              <circle cx="-6" cy="8.2" r="1.6" fill="#C78A36" />
              <path d="M2 -7 C7 -4 10 2 11 7 H1 C1 2 1 -4 2 -7 Z" fill="url(#sbBrass)" stroke="#FFF0C4" strokeWidth="0.5" />
              <circle cx="6" cy="8.2" r="1.6" fill="#C78A36" />
            </g>

            {/* Crimson velvet bow */}
            <path d="M0 -8 C-6 -14 -12 -10 -5 -6 M0 -8 C6 -14 12 -10 5 -6" stroke="#C5363B" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            <circle cx="0" cy="-8" r="2.2" fill="#E3B35E" />
          </g>

          {/* Engraved brass collector's footer line */}
          <line x1="20" y1="60" x2="66" y2="60" stroke="rgba(218,176,108,0.34)" strokeWidth="0.8" />
          <text x="92" y="62.5" textAnchor="middle" fill="#D9B06C" fontSize="6.8" fontFamily="Georgia, serif" letterSpacing="1.6" opacity="0.82">NOEL STUDY</text>
          <line x1="118" y1="60" x2="164" y2="60" stroke="rgba(218,176,108,0.34)" strokeWidth="0.8" />
        </svg>
      </div>

      {/* Compact fallback strip for short windows (<= 700px) */}
      <div className="gm-hearth-compact-trim">
        <svg viewBox="0 0 172 24" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M10 14 Q46 7 86 13 Q126 7 162 14" stroke="#2B5B40" strokeWidth="2.4" strokeLinecap="round" />
          <path d="M22 12 L16 8 M36 10 L31 6 M52 10 L48 6 M120 10 L124 6 M136 10 L141 6 M150 12 L156 8" stroke="#3D7A57" strokeWidth="1.2" strokeLinecap="round" />
          <circle cx="86" cy="13" r="3.4" fill="#E3B35E" stroke="#FFF0C4" strokeWidth="0.6" />
          <circle cx="77" cy="14" r="2.2" fill="#C9403B" />
          <circle cx="95" cy="14" r="2.2" fill="#C9403B" />
        </svg>
      </div>
    </div>
  )
})
