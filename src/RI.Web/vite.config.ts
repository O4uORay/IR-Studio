import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

function inlineSingleFileHtml(mode:string): Plugin {
  return {
    name: 'ir-inline-singlefile-html',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const htmlAsset = Object.values(bundle).find(
        item => item.type === 'asset' && item.fileName === 'index.html'
      )
      if (!htmlAsset || htmlAsset.type !== 'asset') return

      const cssChunks = Object.values(bundle).filter(
        item => item.type === 'asset' && item.fileName.endsWith('.css')
      )
      const jsChunks = Object.values(bundle).filter(
        item => item.type === 'chunk' && item.isEntry && item.fileName.endsWith('.js')
      )

      let html = typeof htmlAsset.source === 'string'
        ? htmlAsset.source
        : new TextDecoder().decode(htmlAsset.source)

      // Strip external stylesheet links and module script tags referencing bundled assets
      html = html.replace(/<link[^>]*rel=["']stylesheet["'][^>]*>\s*/gi, '')
      html = html.replace(/<link[^>]*rel=["']modulepreload["'][^>]*>\s*/gi, '')
      html = html.replace(/<script[^>]*src=["'][^"']+["'][^>]*>\s*<\/script>\s*/gi, '')

      const inlinedCss = cssChunks
        .map(item => {
          if (item.type !== 'asset') return ''
          const raw = typeof item.source === 'string'
            ? item.source
            : new TextDecoder().decode(item.source)
          const clean = raw
            .replace(/-webkit-backdrop-filter:[^;}]+;?/gi, '')
            .replace(/<\/style/gi, '<\\/style')
          // Keep the embedded document compact without changing the decoded CSS.
          // Restore repeated CSS phrases synchronously before the first React render.
          const phrases = ['var(--','border-radius:','background:','color:','display:',
            'align-items:','transition:','padding:','position:','box-shadow:','font-size:',
            'justify-content:', 'flex-direction:', 'border:1px solid ', 'pointer-events:',
            'overflow:hidden', 'white-space:nowrap', 'transform:', 'text-overflow:ellipsis',
          'font-weight:',
          'grid-template-columns:',
          'flex-shrink:0',
          'backdrop-filter:',
          'letter-spacing:',
          'line-height:',
          'box-sizing:border-box',
          'border-bottom:',
          'border-top:',
          'border-color:',
          'margin-top:',
          'margin-bottom:',
          'rgba(255,255,255,',
          'rgba(0,0,0,',
          'background-color:',
          'cursor:pointer',
          'user-select:none',
          'flex-direction:column',
          'display:inline-flex',
          'font-family:',
          'text-align:center',
          'border-radius:999px',
          'flex-wrap:wrap',
          'overflow-y:auto',
          'min-width:0',
          'min-height:0','--text-secondary','--text-primary','--text-muted','--border-subtle','--ir-accent','--surface-panel','--surface-','--ir-','--cs-','--text-','--border-','--shadow-','transparent','!important','width:100%','height:100%','relative','absolute','center','solid ','cubic-bezier(','opacity:','max-width:','overflow:','color-mix(in srgb,','background-image:','translateY(','translateX(']
          const tokens = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&()*+,-.:;=?@^_'
          if (phrases.length > tokens.length) this.error('Too many CSS phrases')
          if (/[~][A-Z]|<\/script/i.test(clean)) this.error('Unexpected inline style delimiter')
          const packed = phrases.reduce((s, phrase, i) => s.replaceAll(phrase, '~'+tokens[i]), clean)
          const unpacked = packed.replace(/~([A-Za-z0-9!#$%&()*+,.:;=?@^_-])/g, (_, c) => phrases[tokens.indexOf(c)])
          if (unpacked !== clean) this.error('Inline style round-trip failed')
          return `<script type="text/plain">${packed}</script><script>(()=>{const s=document.currentScript.previousElementSibling,k="${tokens}",d=${JSON.stringify(phrases)},t=document.createElement("style");t.textContent=s.textContent.replace(/~([A-Za-z0-9!#$%&()*+,.:;=?@^_-])/g,(_,c)=>d[k.indexOf(c)]);s.replaceWith(t)})()</script>`
        })
        .join('\n')

      // Keep the expensive roots out of all unrelated windows, including
      // accidental imports through re-export modules. The plain web build
      // continues to support in-page editing with no native host.
      if (desktopEntries[mode]) {
        const modules = jsChunks.flatMap(chunk => chunk.type === 'chunk' ? Object.keys(chunk.modules) : [])
        for (const [owner,file] of [['prism','ImageEditor'],['cut','VideoStudio']]) {
          const included = modules.some(path => path.replaceAll('\\','/').endsWith('/canvas/'+file+'.tsx'))
          if (included !== (owner === mode || (mode === "workbench" && owner === "prism"))) this.error(mode+' editor boundary: '+file)
        }
      }

      const inlinedJs = jsChunks
        .map(item => {
          if (item.type !== 'chunk') return ''
          return `<script>${item.code.replace(/<\/script/gi, '<\\/script')}</script>`
        })
        .join('\n')

      if (inlinedCss) {
        html = html.includes('</head>')
          ? html.replace('</head>', () => `${inlinedCss}\n</head>`)
          : `${inlinedCss}\n${html}`
      }
      if (inlinedJs) {
        html = html.includes('</body>')
          ? html.replace('</body>', () => `${inlinedJs}\n</body>`)
          : `${html}\n${inlinedJs}`
      }

      const inlined = [...cssChunks, ...jsChunks]
      const leftovers = Object.values(bundle).filter(item => item !== htmlAsset && !inlined.includes(item))
      if (jsChunks.length !== 1 || leftovers.length) {
        this.error('IR Studio requires one entry and no external build assets.')
      }
      // Both document hosts stream this asset. Validate structure instead of data-URL size.
      if (!inlinedCss || !inlinedJs || !html.includes('</head>') || !html.includes('</body>') ||
          !html.includes(inlinedCss) || !html.includes(inlinedJs) ||
          /<(?:script\b[^>]*\bsrc|link\b[^>]*\bhref)\s*=/i.test(html)) {
        this.error('IR Studio requires a complete, self-contained application document.')
      }
      htmlAsset.source = html
      for (const item of inlined) delete bundle[item.fileName]
    }
  }
}

const desktopEntries: Readonly<Record<string,string>> = {
  workbench: '/src/desktop.tsx',
  viewer: '/src/viewer/entry.tsx',
  prism: '/src/editorEntries/prism.tsx',
  cut: '/src/editorEntries/cut.tsx',
}

function selectDesktopEntry(source:string):Plugin {
  return {
    name: 'ir-desktop-entry',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const entry = '/src/main.tsx'
        if(!html.includes(entry))throw Error('IR viewer entry unavailable')
        return html.replace(entry, source)
      }
    }
  }
}

export default defineConfig(({mode})=>({
  plugins: [react(), ...(desktopEntries[mode]?[selectDesktopEntry(desktopEntries[mode])]:[]), inlineSingleFileHtml(mode)],
  // Dynamic dependencies are inlined by Rolldown. Its generated preload
  // helper never resolves a remote module in these classic-script documents.
  define: { 'import.meta.resolve': 'undefined', 'import.meta.url': 'document.baseURI' },
  // The bundled desktop uses its private origin. No module preload URLs.
  base: desktopEntries[mode] ? '/' : './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    target: 'chrome120',
    cssCodeSplit: false,
    modulePreload: false,
    cssMinify: 'lightningcss',
    cssTarget: 'chrome120',
    assetsInlineLimit: 100_000_000,
    rollupOptions: {
      output: {
        format: 'iife', codeSplitting: false
      }
    }
  }
}))
