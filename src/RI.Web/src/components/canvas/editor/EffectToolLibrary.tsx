import { tr, useInterfaceLanguage, inEnglish } from '../../../utils/uiLanguage'
import { memo, useId, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronRight, Search, Star } from 'lucide-react'
import { EFFECT_CATALOG, type EffectType } from '../../../utils/imageEffects'

export interface EffectToolLibraryProps {
  /** Add to the active chain and show its controls */
  onAddEffect: (type: EffectType) => void
  /** Currently active target pipeline label (e.g. '原图主画面' or '调整图层 1') */
  targetLabel?: string
  searchQuery: string
  onSearchChange: (q: string) => void
  activeCategory: string
  onCategoryChange: (cat: string) => void
  disabled?: boolean
}

const FAV_STORAGE_KEY = 'ir-creative-tool-favs-v1'
const RECENT_STORAGE_KEY = 'ir-creative-tool-recent-v1'

function loadStringList(key: string): EffectType[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? arr.filter((x): x is EffectType => typeof x === 'string') : []
  } catch {
    return []
  }
}

function saveStringList(key: string, list: EffectType[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list))
  } catch { /* ignore storage quota errors */ }
}

const LIB_CATEGORIES = [
  { key: 'all', label: '全部' },
  { key: 'fav', label: '收藏' },
  { key: 'color', label: '调色', types: ['colorBasic', 'colorWheels', 'hsl', 'toneCurve'] },
  { key: 'lens', label: '镜头与模糊', types: ['blur', 'lens', 'optics', 'gradient'] },
  { key: 'film', label: '胶片与颗粒', types: ['film', 'grain', 'detail', 'lut'] }
] as const

/** The same miniature is used in the catalog and in the ordered processing chain. */
export const EffectVisualTileArt = memo(function EffectVisualTileArt({ type }: { type: EffectType }) {
  const id = useId().replace(/:/g, '')
  if (type === 'colorWheels') return <span className="optic-wheel-set" aria-hidden><i/><i/><i/></span>
  if (type === 'hsl') return <span className="optic-spectrum" aria-hidden><i/><i/></span>
  if (type === 'gradient' || type === 'lens' || type === 'blur' || type === 'detail') {
    return <span className={'optic-plate optic-' + type} aria-hidden><i/></span>
  }
  return (
    <svg viewBox="0 0 120 80" className="optic-graphic" aria-hidden preserveAspectRatio="xMidYMid slice">
      {type === 'colorBasic' && <>
        {Array.from({ length: 10 }, (_, i) =>
          <rect key={i} x={i * 12} y="0" width="12.2" height="80" fill={'hsl(0 0% ' + (12 + i * 8.7) + '%)'} />)}
        <circle cx="60" cy="40" r="25" fill="#111" stroke="#ddd" strokeWidth="1.2"/>
        <path d="M60 18a22 22 0 0 1 0 44Z" fill="#fff"/>
        <path d="M60 13V67M33 40H87" stroke="#888" strokeWidth=".6"/>
      </>}
      {type === 'toneCurve' && <>
        <path d="M20 0V80M40 0V80M60 0V80M80 0V80M100 0V80M0 20H120M0 40H120M0 60H120M10 72L110 8" stroke="#494949" strokeWidth=".8"/>
        <path d="M10 72C42 71 42 64 60 40S78 10 110 8" fill="none" stroke="#e9ebef" strokeWidth="2.5" />
        {[ [10,72],[46,57],[74,23],[110,8] ].map(([x,y]) => <rect key={x} x={x-3} y={y-3} width="6" height="6" fill="#a6dfff" stroke="#121212"/>)}
      </>}
      {type === 'lut' && <g transform="translate(60 40)">
        {[0,120,240].map((r,i) => <g key={r} transform={'rotate('+r+') skewY(-30) scale(1 .86)'}>
          {Array.from({length:16},(_,k) => <rect key={k} x={k%4*7.25+.3} y={Math.floor(k/4)*8.4+.4} width="6.95" height="8.1"
            fill={'hsl('+(i*116+k%4*17)+' 68% '+(74-Math.floor(k/4)*11)+'%)'}/>)}
        </g>)}
      </g>}
      {type === 'optics' && <>
        <defs><radialGradient id={id}>{['#ffffed','#ffdda0','#fc9b4d99','#e766292a','#0000'].map((c,i)=><stop key={c} offset={[0,.19,.36,.65,1][i]} stopColor={c}/>)}</radialGradient></defs>
        <circle cx="60" cy="40" r="54" fill={'url(#'+id+')'}/>
        <path fill="#fffdea" d="M60 6 Q62 38 112 40 Q62 42 60 74 Q58 42 8 40 Q58 38 60 6"/>
        <circle cx="60" cy="40" r="9" fill="#fff"/>
      </>}
      {type === 'film' && <g transform="rotate(-12 60 40)">
        <rect x="-10" y="5" width="145" height="70" fill="#6d3821"/>
        {Array.from({length:14},(_,i)=><path key={i} fill="#efdfb9" d={'M'+(i*10-5)+' 8h6v6h-6z m0 58h6v6h-6z'}/>)}
        {[-1,0,1].map(i=><g key={i} transform={'translate('+(i*68)+')'}>
          <rect x="28" y="17" width="64" height="46" fill="#e0ab68"/>
          <circle cx="69" cy="33" r="10" fill="#ffe6ae"/>
          <path d="M28 52L50 33L72 51L92 40V63H28Z" fill="#81452a"/>
          <path d="M28 60L68 47L92 56V63H28Z" fill="#1b3438"/>
        </g>)}
      </g>}
      {type === 'grain' && <>
        <defs><filter id={id}><feTurbulence type="fractalNoise" baseFrequency=".48" numOctaves="2" seed="24"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="2"/></feComponentTransfer></filter></defs>
        <rect width="120" height="80" filter={'url(#'+id+')'}/>
        <path d="M0 0H47L12 80H0Z" fill="#0009"/><path d="M120 0H106L71 80H120Z" fill="#fff6"/>
      </>}
    </svg>
  )
})

export const EffectToolLibrary = memo(function EffectToolLibrary({
  onAddEffect,
  targetLabel = tr("原图主画面"),
  searchQuery,
  onSearchChange,
  activeCategory,
  onCategoryChange,
  disabled = false
}: EffectToolLibraryProps) {
  const language = useInterfaceLanguage()
  const [favorites, setFavorites] = useState<EffectType[]>(() => loadStringList(FAV_STORAGE_KEY))
  const [recents, setRecents] = useState<EffectType[]>(() => loadStringList(RECENT_STORAGE_KEY))
  const [collapsed, setCollapsed] = useState<string[]>(() => {
    try { return JSON.parse(sessionStorage.getItem('ir.catalog.folded') || '[]') as string[] } catch { return [] }
  })
  const toggleSection = (key: string) => {
    const next = collapsed.includes(key) ? collapsed.filter(x => x !== key) : [...collapsed, key]
    setCollapsed(next)
    try { sessionStorage.setItem('ir.catalog.folded', JSON.stringify(next)) } catch { /* Session only */ }
  }
  const scrollRef = useRef<HTMLDivElement>(null)

  const toggleFav = (type: EffectType) => {
    setFavorites(prev => {
      const next = prev.includes(type) ? prev.filter(x => x !== type) : [type, ...prev]
      saveStringList(FAV_STORAGE_KEY, next)
      return next
    })
  }

  const triggerAdd = (type: EffectType) => {
    if (disabled) return
    setRecents(prev => {
      const next = [type, ...prev.filter(x => x !== type)].slice(0, 5)
      saveStringList(RECENT_STORAGE_KEY, next)
      return next
    })
    onAddEffect(type)
  }

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const saved = Number(sessionStorage.getItem('ir-tool-lib-scroll') || '0')
    if (saved > 0) el.scrollTop = saved
    const onScroll = () => sessionStorage.setItem('ir-tool-lib-scroll', String(el.scrollTop))
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [])

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return EFFECT_CATALOG.filter(item => {
      if (activeCategory === 'fav' && !favorites.includes(item.type)) return false
      if (activeCategory !== 'all' && activeCategory !== 'fav' && item.category !== activeCategory) return false
      if (q && !tr(item.shortName).toLowerCase().includes(q) && !item.name.toLowerCase().includes(q) && !item.shortName.toLowerCase().includes(q) && !tr(item.description).toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [activeCategory, searchQuery, favorites, language])

  const recentEntries = useMemo(
    () => recents.map(t => EFFECT_CATALOG.find(e => e.type === t)).filter((x): x is (typeof EFFECT_CATALOG)[number] => Boolean(x)),
    [recents]
  )

  return (
    <div className="itl-library prism-tool-drawer-body" data-tool-library="true">
      <div className="prism-tool-drawer-head">
        <div className="prism-tool-drawer-title">
          <strong>{tr('添加效果')}</strong>
          <span className="prism-tool-target" title={tr('作用图层')}>→ {targetLabel}</span>
        </div>
      </div>

      <div className="iep-preset-search prism-tool-search">
        <Search size={13} />
        <input
          type="search"
          placeholder={tr('搜索工具（色轮 / 移轴 / 颗粒）…')}
          value={searchQuery}
          onChange={e => onSearchChange(e.currentTarget.value)}
          aria-label={tr('搜索效果工具')}
        />
      </div>

      <div className="prism-tool-cats" role="tablist" aria-label={tr('工具分类')}>
        {LIB_CATEGORIES.slice(0,2).map(c => (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={activeCategory === c.key}
            className={`prism-cat-tab ${activeCategory === c.key ? 'is-active' : ''}`}
            onClick={() => onCategoryChange(c.key)}
          >
            {tr(c.label)}
          </button>
        ))}
      </div>

      <div ref={scrollRef} className="itl-scroll">
        {activeCategory === 'all' && !searchQuery.trim() && recentEntries.length > 0 && (
          <div className="itl-recent-strip">
            <span className="itl-section-label">{tr('最近使用')}</span>
            <div className="itl-recent-chips">
              {recentEntries.map(item => (
                <button
                  key={item.type}
                  type="button"
                  disabled={disabled}
                  className="prism-recent-chip"
                  draggable={!disabled}
                  onDragStart={e => {
                    e.dataTransfer.effectAllowed = 'copy'
                    e.dataTransfer.setData('application/x-ir-effect-type', item.type)
                  }}
                  onClick={() => triggerAdd(item.type)}
                  title={inEnglish() ? tr(item.name) + ' · ' + tr(item.description) : `单击添加「${item.name}」：${item.description}`}
                >
                  {tr(item.shortName)}
                </button>
              ))}
            </div>
          </div>
        )}

        {filtered.length === 0 ? (
          <p className="iep-preset-empty">
            {activeCategory === 'fav' ? tr('暂无收藏工具，悬停方格点击星标或右键即可收藏。') : tr('未找到匹配的效果工具。')}
          </p>
        ) : (
          LIB_CATEGORIES.slice(2).map(group => {
            if (!('types' in group)) return null
            const items = group.types.flatMap(type => filtered.filter(item => item.type === type))
            if (!items.length) return null
            const expanded = Boolean(searchQuery.trim()) || !collapsed.includes(group.key)
            return <section key={group.key} className="prism-catalog-group">
              <button type="button" aria-expanded={expanded} className="prism-catalog-heading"
                disabled={Boolean(searchQuery.trim())} onClick={() => toggleSection(group.key)}>
                <ChevronRight size={14}/>{tr(group.label)}<small>{items.length}</small>
              </button>
              {expanded && (
                <div className="prism-tool-grid" role="list" aria-label={tr('效果工具网格')}>
                  {items.map(item => {
                    const isFav = favorites.includes(item.type)
                    return (
                      <div
                        key={item.type}
                        role="listitem"
                        tabIndex={disabled ? -1 : 0}
                        className={`prism-tool-cell ${disabled ? 'is-disabled' : ''}`}
                        data-tool-tile={item.type}
                        data-add-effect={item.type}
                        draggable={!disabled}
                        title={inEnglish() ? tr(item.name) + ' · ' + tr(item.description) : `${item.name} — ${item.description}（单击添加 · 拖拽插入指定位置 · 右键收藏）`}
                        onClick={() => triggerAdd(item.type)}
                        onKeyDown={e => {
                          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault()
                            triggerAdd(item.type)
                          }
                        }}
                        onContextMenu={e => {
                          e.preventDefault()
                          toggleFav(item.type)
                        }}
                        onDragStart={e => {
                          if (disabled) return
                          e.dataTransfer.effectAllowed = 'copy'
                          e.dataTransfer.setData('application/x-ir-effect-type', item.type)
                        }}
                      >
                        <div className="prism-tool-icon-box">
                          <EffectVisualTileArt type={item.type} />
                          <button
                            type="button"
                            className={`prism-cell-fav ${isFav ? 'is-fav' : ''}`}
                            aria-label={(isFav ? tr("取消收藏") : tr("收藏")) + " " + tr(item.name)}
                            title={isFav ? tr('取消收藏') : tr('收藏常用效果')}
                            onClick={e => {
                              e.stopPropagation()
                              toggleFav(item.type)
                            }}
                          >
                            <Star size={13} fill={isFav ? 'currentColor' : 'none'} />
                          </button>
                        </div>
                        <span className="prism-tool-cell-name">{tr(item.shortName)}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </section>
          })
        )}
      </div>

      <div className="prism-tool-drawer-foot">
        <span>{tr('单击直接添加 · 拖拽至底部效果链插入 · 右键收藏')}</span>
      </div>
    </div>
  )
})

