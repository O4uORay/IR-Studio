package app.irsync

import com.sun.net.httpserver.HttpServer
import java.io.ByteArrayInputStream
import java.net.InetSocketAddress
import java.util.concurrent.CancellationException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.*
import org.junit.Test

class ProtocolTest {
    @Test fun parsesOnlyValidLanPairing() {
        val endpoint = Endpoint.parseQr("""{"ip":"10.20.30.40","port":43822,"token":"temporary-key"}""")
        assertEquals("10.20.30.40:43822", endpoint.address)
        assertEquals("temporary-key", endpoint.token)
        assertFalse(endpoint.toString().contains("temporary-key"))
        for (text in listOf("https://example.org", """{"ip":"8.8.8.8","port":8080,"token":"abc"}""",
            """{"ip":"10.20.30.40","port":65536,"token":"abc"}""",
            """{"ip":"10.20.30.40","port":8080,"token":"bad token"}""")) {
            assertThrows(IllegalArgumentException::class.java) { Endpoint.parseQr(text) }
        }
    }

    @Test fun decodesImageLuminanceThroughTheCameraQrPath() {
        val data = """{"ip":"10.20.30.40","port":43822,"token":"fixture"}"""
        val pixels = com.google.zxing.qrcode.QRCodeWriter().encode(data, com.google.zxing.BarcodeFormat.QR_CODE, 240, 240)
        val luminance = ByteArray(pixels.width * pixels.height) { index ->
            if (pixels.get(index % pixels.width, index / pixels.width)) 0.toByte() else 255.toByte()
        }
        val source = com.google.zxing.PlanarYUVLuminanceSource(luminance, pixels.width, pixels.height,
            0, 0, pixels.width, pixels.height, false)
        val decoded = com.google.zxing.qrcode.QRCodeReader()
            .decode(com.google.zxing.BinaryBitmap(com.google.zxing.common.HybridBinarizer(source))).text
        assertEquals(Endpoint("10.20.30.40", 43822, "fixture"), Endpoint.parseQr(decoded))
    }
    @Test fun encodesUnicodeSpacesAndLiteralPlus() {
        assertEquals("DCIM%2F%E6%97%85%E8%A1%8C%20%E7%9B%B8%E5%86%8C%2F%E7%85%A7%E7%89%87%20%2B1%25.jpg",
            encodePath("DCIM/旅行 相册/照片 +1%.jpg"))
    }

    @Test fun filtersOnlyExactExistingFingerprints() {
        val original = Fingerprint("DCIM/Camera/a.jpg", 40, 1_700_000_000_000L)
        val changed = original.copy(mtime = original.mtime + 1000)
        val otherAlbum = original.copy(relativePath = "Pictures/Camera/a.jpg")
        assertEquals(listOf(changed, otherAlbum), incremental(listOf(original, changed, otherAlbum), setOf(original)) { it })
    }

    @Test fun streamsThreeUploadsWithCorrectHeadersAndFixedLength() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val handlers = Executors.newCachedThreadPool()
        val writers = Executors.newFixedThreadPool(3)
        val peak = AtomicInteger()
        val active = AtomicInteger()
        val arrived = CountDownLatch(3)
        val payload = ByteArray(256 * 1024) { (it % 113).toByte() }
        val file = Fingerprint("DCIM/相 册/image +.jpg", payload.size.toLong(), 1_700_000_000_000)
        val serverErrors = java.util.concurrent.ConcurrentLinkedQueue<Throwable>()
        server.executor = handlers
        server.createContext("/api/upload") { exchange ->
            peak.accumulateAndGet(active.incrementAndGet(), ::maxOf)
            try {
                val headers = exchange.requestHeaders
                assertEquals("Bearer session-1", headers.getFirst("Authorization"))
                assertEquals("stable-device", headers.getFirst("X-IR-Device"))
                assertEquals(encodePath(file.relativePath), headers.getFirst("X-IR-Path"))
                assertEquals("1700000000000", headers.getFirst("X-IR-Mtime"))
                assertEquals(payload.size.toString(), headers.getFirst("Content-Length"))
                assertNull(headers.getFirst("Transfer-Encoding"))
                assertArrayEquals(payload, exchange.requestBody.readBytes())
                arrived.countDown()
                assertTrue(arrived.await(5, TimeUnit.SECONDS))
                respond(exchange, """{"imported":true}""")
            } catch (error: Throwable) {
                serverErrors.add(error)
                exchange.close()
            } finally { active.decrementAndGet() }
        }
        server.start()
        try {
            val client = PcClient(Endpoint("127.0.0.1", server.address.port, "session-1"))
            val requests = (0..2).map {
                writers.submit { client.upload(RequestScope(), "stable-device", file, { ByteArrayInputStream(payload) }) {} }
            }
            requests.forEach { it.get(10, TimeUnit.SECONDS) }
            assertTrue(serverErrors.toString(), serverErrors.isEmpty())
            assertEquals(3, peak.get())
        } finally {
            server.stop(0)
            handlers.shutdownNow()
            writers.shutdownNow()
        }
    }

    @Test fun cancelsAnInFlightRequest() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val arrived = CountDownLatch(1)
        val release = CountDownLatch(1)
        server.createContext("/api/ping") { exchange ->
            arrived.countDown()
            release.await(5, TimeUnit.SECONDS)
            exchange.close()
        }
        server.start()
        val worker = Executors.newSingleThreadExecutor()
        val scope = RequestScope()
        try {
            val client = PcClient(Endpoint("127.0.0.1", server.address.port, "token"))
            val request = worker.submit<Boolean> {
                try { client.ping(scope); false } catch (_: CancellationException) { true }
            }
            assertTrue(arrived.await(3, TimeUnit.SECONDS))
            scope.cancel()
            assertTrue(request.get(2, TimeUnit.SECONDS))
        } finally {
            release.countDown()
            server.stop(0)
            worker.shutdownNow()
        }
    }

    private fun respond(exchange: com.sun.net.httpserver.HttpExchange, json: String) {
        val bytes = json.toByteArray(Charsets.UTF_8)
        exchange.sendResponseHeaders(200, bytes.size.toLong())
        exchange.responseBody.use { it.write(bytes) }
    }
}
