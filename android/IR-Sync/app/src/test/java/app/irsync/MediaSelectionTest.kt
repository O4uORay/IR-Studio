package app.irsync

import org.junit.Test
import org.junit.Assert.*

class MediaSelectionTest {
    private val first=Fingerprint("DCIM/Trips/a.png",123,1)
    private val second=Fingerprint("DCIM/Trips/b.png",207,1)
    private val third=Fingerprint("Pictures/Trips/c.png",70,2)
    @Test fun individualAndMixedFolders() {
        val state=MediaSelection()
        state.set(first,true)
        state.set(first,true)
        assertEquals(1,state.size)
        state.set(third,true)
        state.set(second,true)
        assertEquals(2,state.albumCount)
        assertEquals(400L,state.bytes)
        state.set(first,false)
        state.set(first,false)
        assertEquals(1,state.count("DCIM/Trips"))
        assertEquals(1,state.count("Pictures/Trips"))
        assertEquals(277L,state.bytes)
        assertFalse(first in state)
        state.set(second,false)
        assertEquals(1,state.albumCount)
        state.retain(emptyList())
        assertEquals(0L,state.bytes)
        assertEquals(0,state.size)
    }
}
