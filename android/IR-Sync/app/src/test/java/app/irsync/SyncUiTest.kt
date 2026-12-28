package app.irsync

import org.junit.Test
import org.junit.Assert.*
import kotlin.math.abs

class SyncUiTest {
    @Test fun scanFillsWithoutStretchAndCropMatches() {
        for ((w,h) in listOf(1080 to 2400, 2400 to 1080, 1080 to 1920, 680 to 704, 1200 to 2000))
        for ((x,y) in listOf(1280 to 960, 1280 to 720, 640 to 480))
        for (sensor in listOf(0,90,180,270)) for (display in listOf(0,90,180,270)) {
            val fit=ScanFit.calculate(w,h,x,y,sensor,display)
            val sx=fit.scaleX*w/(if(sensor%180==0)x else y)
            val sy=fit.scaleY*h/(if(sensor%180==0)y else x)
            assertEquals(sx,sy,.0001f)
            val sideways=(sensor-display)%180!=0
            val dx=(if(sideways)y else x)*sx-w
            val dy=(if(sideways)x else y)*sy-h
            assertTrue(minOf(dx,dy) >= -.001f && minOf(dx,dy)<.001f)
            assertEquals(-display.toFloat(),fit.rotate,0f)
            assertTrue(abs(fit.finder-fit.cropSide*sx)<=sx*.51f)
        }
    }
    @Test fun filteredSelectionPreservesOtherFolders() {
        val a=Album("Pictures/Camera","Camera",emptyList())
        val b=Album("DCIM/Camera","Camera",emptyList())
        val selected=mutableSetOf(a.path)
        val subset=filterAlbums(listOf(a,b)," DCim ")
        assertEquals(listOf(b),subset)
        toggleVisible(selected,subset)
        assertEquals(setOf(a.path,b.path),selected)
        toggleVisible(selected,subset)
        assertEquals(setOf(a.path),selected)
        assertEquals(2,filterAlbums(listOf(a,b),"camera").size)
    }
}
