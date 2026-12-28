package app.irsync

import java.io.IOException
import java.io.InputStream
import java.net.Proxy
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import org.json.JSONArray
import org.json.JSONObject

data class Endpoint(val ip: String, val port: Int, val token: String) {
    val address: String get() = "$ip:$port"

    companion object {
        private val tokenPattern = Regex("[A-Za-z0-9._~-]{1,256}")

        fun parseQr(text: String): Endpoint {
            require(text.length <= 1024) { words("二维码内容过长。","QR code too long.") }
            val json = try { JSONObject(text) } catch (_: Exception) {
                throw IllegalArgumentException(words("请扫描电脑 IR Sync 的连接二维码。","Scan the IR Sync code shown on your PC."))
            }
            val port = json.opt("port")
            require(port is Int) { words("二维码缺少有效端口。","Invalid port in QR code.") }
            return fromInput(json.optString("ip"), port.toString(), json.optString("token"))
        }

        fun fromInput(address: String, port: String, token: String): Endpoint {
            val ip = address.trim()
            val octets = ip.split('.')
            val nums = octets.map { it.toIntOrNull() ?: -1 }
            val local = nums.size == 4 && nums.all { it in 0..255 } &&
                octets.zip(nums).all { (text, number) -> text == number.toString() } &&
                (nums[0] == 10 || nums[0] == 172 && nums[1] in 16..31 ||
                    nums[0] == 192 && nums[1] == 168 || nums[0] == 169 && nums[1] == 254)
            require(local) { words("请输入电脑二维码里的局域网 IPv4 地址。","Enter the local IPv4 address from IR Studio.") }
            val number = port.trim().toIntOrNull()
            require(number != null && number in 1..65535) { words("端口须为 1–65535。","Port must be 1–65535.") }
            val secret = token.trim()
            require(tokenPattern.matches(secret)) { words("请检查会话 Token。","Check your session token.") }
            return Endpoint(ip, number, secret)
        }
    }

    override fun toString(): String = address
}

data class Pc(val name: String, val directory: String)
data class Fingerprint(val relativePath: String, val size: Long, val mtime: Long) {
    fun json() = JSONObject().put("relativePath", relativePath).put("size", size).put("mtime", mtime)
}

fun encodePath(path: String): String {
    val digits = "0123456789ABCDEF"
    return buildString {
        for (byte in path.toByteArray(Charsets.UTF_8)) {
            val value = byte.toInt() and 0xFF
            if (value in 65..90 || value in 97..122 || value in 48..57 || value == 45 || value == 46 || value == 95 || value == 126) {
                append(value.toChar())
            } else {
                append('%')
                append(digits[value ushr 4])
                append(digits[value and 15])
            }
        }
    }
}

fun <T> incremental(files: List<T>, known: Set<Fingerprint>, fingerprint: (T) -> Fingerprint): List<T> =
    files.filterNot { fingerprint(it) in known }

class RequestScope {
    private val stopped = AtomicBoolean()
    private val calls = ConcurrentHashMap.newKeySet<Call>()
    val cancelled: Boolean get() = stopped.get()

    fun ensureActive() {
        if (stopped.get() || Thread.currentThread().isInterrupted) throw CancellationException()
    }

    fun track(call: Call): Call {
        calls.add(call)
        if (stopped.get()) {
            calls.remove(call)
            call.cancel()
            throw CancellationException()
        }
        return call
    }

    fun release(call: Call) { calls.remove(call) }

    fun cancel() {
        if (stopped.compareAndSet(false, true)) calls.forEach(Call::cancel)
    }
}

class HttpFailure(val status: Int) : IOException(when (status) {
    401 -> words("电脑接收会话已失效，请重新扫码。","Session expired. Scan again.")
    409 -> words("电脑暂时无法保存该文件。","The PC cannot save this file.")
    413 -> words("请求超过接收端的大小限制。","Request exceeds size limit.")
    429 -> words("接收端正在处理其他上传，请重试。","PC is busy. Try again.")
    else -> words("电脑返回 HTTP $status。","HTTP $status from PC.")
})

class PcClient(private val endpoint: Endpoint, private val http: OkHttpClient = defaultHttp) {
    fun ping(scope: RequestScope): Pc {
        val json = exchange(request("ping").get().build(), scope)
        return Pc(json.getString("pcName"), json.getString("directory"))
    }

    fun check(scope: RequestScope, deviceId: String, files: List<Fingerprint>): Set<Fingerprint> {
        val body = JSONObject().put("deviceId", deviceId).put("files", JSONArray(files.map(Fingerprint::json)))
        val output = exchange(request("check-fingerprints").post(body.toString().toRequestBody(jsonType)).build(), scope)
            .getJSONArray("existing")
        return (0 until output.length()).mapTo(HashSet()) { index ->
            val item = output.getJSONObject(index)
            Fingerprint(item.getString("relativePath"), item.getLong("size"), item.getLong("mtime"))
        }
    }

    // A 1.1 receiver has no batch endpoint. Keep its per-file protocol intact.
    fun begin(scope: RequestScope, total: Int): String? {
        val id=java.util.UUID.randomUUID().toString().replace("-","")
        try { batch(scope,id,"start",total) }
        catch (e:HttpFailure) { if(e.status==404)return null else throw e }
        return id
    }

    fun batch(scope:RequestScope,id:String,phase:String,total:Int,skipped:Int=0,bytes:Long=0) {
        val body=JSONObject().put("id",id).put("phase",phase).put("total",total)
            .put("skipped",skipped).put("bytes",bytes)
        val ack=exchange(request("sync-batch").post(body.toString().toRequestBody(jsonType)).build(),scope)
        if(!ack.optBoolean("accepted"))throw IOException(words("电脑未确认同步任务。","PC did not acknowledge the sync."))
    }

    fun upload(scope: RequestScope, deviceId: String, file: Fingerprint, source: () -> InputStream, batchId:String?=null, transferred: (Int) -> Unit):Boolean {
        val body = object : RequestBody() {
            override fun contentType() = binaryType
            override fun contentLength() = file.size
            override fun isOneShot() = true
            override fun writeTo(sink: BufferedSink) {
                scope.ensureActive()
                source().use { stream ->
                    val buffer = ByteArray(128 * 1024)
                    var remaining = file.size
                    while (remaining > 0) {
                        scope.ensureActive()
                        val count = stream.read(buffer, 0, minOf(remaining, buffer.size.toLong()).toInt())
                        if (count < 0) throw IOException(words("手机文件已变化，请重新扫描。","File changed. Refresh the album list."))
                        if (count == 0) continue
                        sink.write(buffer, 0, count)
                        remaining -= count
                        transferred(count)
                    }
                    if (stream.read() >= 0) throw IOException(words("手机文件已变化，请重新扫描。","File changed. Refresh the album list."))
                }
            }
        }
        val response = exchange(request("upload")
            .apply { if(batchId!=null)header("X-IR-Batch",batchId) }
            .header("X-IR-Device", deviceId)
            .header("X-IR-Path", encodePath(file.relativePath))
            .header("X-IR-Mtime", file.mtime.toString())
            .post(body).build(), scope)
        if (!response.optBoolean("imported") && !response.optBoolean("duplicate")) {
            throw IOException(words("电脑未确认接收文件。","PC did not confirm receipt."))
        }
        return response.optBoolean("imported")
    }

    private fun request(action: String) = Request.Builder()
        .url("http://${endpoint.address}/api/$action")
        .header("Authorization", "Bearer ${endpoint.token}")

    private fun exchange(request: Request, scope: RequestScope): JSONObject {
        scope.ensureActive()
        val call = scope.track(http.newCall(request))
        if(request.url.encodedPath=="/api/sync-batch")call.timeout().timeout(5,TimeUnit.SECONDS)
        try {
            return call.execute().use { response ->
                if (!response.isSuccessful) throw HttpFailure(response.code)
                val body = response.body ?: throw IOException(words("电脑未返回接收信息。","PC returned no data."))
                val source = body.source()
                val limit = 2L * 1024 * 1024
                if (source.request(limit + 1)) throw IOException(words("电脑回复超过预期大小。","PC response too large."))
                JSONObject(source.readUtf8())
            }
        } catch (error: Exception) {
            scope.ensureActive()
            throw error
        } finally {
            scope.release(call)
        }
    }

    companion object {
        private val jsonType = "application/json; charset=utf-8".toMediaType()
        private val binaryType = "application/octet-stream".toMediaType()
        private val defaultHttp = OkHttpClient.Builder()
            .proxy(Proxy.NO_PROXY)
            .followRedirects(false)
            .followSslRedirects(false)
            .retryOnConnectionFailure(false)
            .connectTimeout(5, TimeUnit.SECONDS)
            .writeTimeout(20, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .connectionPool(okhttp3.ConnectionPool(4, 20, TimeUnit.SECONDS))
            .build()
    }
}
