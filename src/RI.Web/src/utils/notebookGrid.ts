export function nearestSlot(grid:HTMLElement,noteId:string,clientX:number,clientY:number) {
      const slots = grid.querySelectorAll<HTMLElement>('[data-notebook-card-slot]')
      let directHit: string | null = null
      let nearestId: string | null = null
      let nearestDist = 110

      for (let i = 0; i < slots.length; i += 1) {
        const el = slots[i]
        const id = el.dataset.notebookCardSlot
        if (!id || id === noteId) continue
        const r = el.getBoundingClientRect()
        if (r.width <= 0 || r.height <= 0) continue
        if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
          directHit = id
          break
        }
        const cx = r.left + r.width * 0.5
        const cy = r.top + r.height * 0.5
        const dist = Math.hypot(clientX - cx, clientY - cy)
        if (dist < nearestDist) {
          nearestDist = dist
          nearestId = id
        }
      }
      return directHit ?? nearestId
    }
