import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '../src/App'
import { AdaptiveCardImage } from '../src/components/canvas/AdaptiveCardImage'
import { PhoneAlbumWall } from '../src/components/canvas/PhoneAlbums'
import '../src/styles.css'
import type { Asset } from '../src/types'

const item: Asset = {
  id: 1, path: 'X:\\Camera\\sample.jpg', name: 'sample.jpg', extension: '.jpg',
  kind: 'image', width: 1000, height: 800, sizeBytes: 5000, folderId: 1, favorite: false, hidden: false, modifiedAt: 0, hasAi: false,
  thumbUrl: 'https://ir-media.local/asset?path=sample'
}

function Upgrade() {
  const [width, resize] = useState(500)
  return <>
    <button type="button" onClick={() => resize(780)}>800 px</button>
    <article className="cs-card-media" style={{ position: 'relative', width: 220, height: 150 }}>
      <AdaptiveCardImage asset={item} baseUrl={item.thumbUrl!} cardWidth={width} cardHeight={200} fallback={<span>正在加载</span>} />
    </article>
  </>
}

function PhoneFixture() {
  const [scale, setScale] = useState(220)
  const [listView, setList] = useState(false)
  const [order, setOrder] = useState<string[]>(['phone-sample', 'phone-second'])
  const albums = [
    { id: 'phone-sample', workspaceNodeId: 1, folderId: 1, path: 'phone:phone-sample', directCount: 1, totalCount: 1, remotePath: 'DCIM/Camera', name: 'Camera' },
    { id: 'phone-second', workspaceNodeId: 1, folderId: 1, path: 'phone:phone-second', directCount: 1, totalCount: 1, remotePath: 'DCIM/Travel', name: 'Travel' }
  ]
  const secondItem: Asset = { ...item, id: 2, path: 'X:\\Travel\\sample2.jpg', name: 'sample2.jpg', phoneAlbumKey: 'phone-second' }
  return <>
    <button id="phone-scale" onClick={() => setScale(265)}>缩放</button>
    <button id="phone-mode" onClick={() => setList(value => !value)}>切换布局</button>
    <div id="phone-order" data-order={order.join(',')} />
    <PhoneAlbumWall
      albums={albums}
      assets={[{ ...item, phoneAlbumKey: 'phone-sample' }, secondItem]}
      scale={scale}
      listView={listView}
      order={order}
      onOpen={() => {}}
      onImport={() => {}}
      onReorder={next => setOrder(next)}
      onContext={() => {}}
    />
  </>
}

const view = new URLSearchParams(location.search).get('view')
createRoot(document.getElementById('root')!).render(view === 'gallery' || view === 'video' ? <App />
  : view === 'phone' ? <PhoneFixture /> : <Upgrade />)
