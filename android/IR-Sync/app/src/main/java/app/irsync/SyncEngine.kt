package app.irsync

import android.content.ContentResolver
import java.io.IOException
import java.util.concurrent.CancellationException
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorCompletionService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

data class SyncReport(val uploaded: Int, val existing: Int, val failed: Int, val firstFailure: String?)

class TransferProgress {
    @Volatile var checked = 0
    @Volatile var examined = 0
    @Volatile var total = 0
    @Volatile var sending = false
    val uploaded = AtomicInteger()
    val failed = AtomicInteger()
    val bytes = AtomicLong()
}

class SyncEngine(private val resolver: ContentResolver, private val client: PcClient, private val requireOriginal: Boolean) {
    fun sync(scope: RequestScope, device: String, files: List<LocalMedia>, progress: TransferProgress): SyncReport {
        val id=client.begin(scope,files.size)
        try {
            val report=send(scope,device,files,progress,id)
            scope.ensureActive()
            if(id!=null)client.batch(scope,id,if(report.failed==0)"complete" else "failed",files.size)
            return report
        } catch (failure:Exception) {
            // Cancellation aborts in-flight calls, so notify with a distinct,
            // short-lived request. Never retry the file uploads here.
            if (id!=null) runCatching {
                val reason=if(failure is CancellationException || failure is InterruptedException)"canceled" else "failed"
                client.batch(RequestScope(),id,reason,files.size)
            }
            throw failure
        }
    }

    private fun send(scope:RequestScope,device:String,files:List<LocalMedia>,progress:TransferProgress,id:String?):SyncReport {
        progress.examined = files.size
        val todo = ArrayList<LocalMedia>(files.size)
        for (batch in files.chunked(512)) {
            scope.ensureActive()
            val known = client.check(scope, device, batch.map(LocalMedia::fingerprint))
            todo.addAll(incremental(batch, known, LocalMedia::fingerprint))
            progress.checked += batch.size
        }
        if(id!=null)client.batch(scope,id,"ready",files.size,files.size-todo.size,todo.sumOf { it.fingerprint.size })
        val duplicates=AtomicInteger()
        progress.total = todo.size
        progress.sending = true
        if (todo.isEmpty()) return SyncReport(0, files.size, 0, null)
        val cursor = AtomicInteger()
        val firstFailure = AtomicReference<String>()
        val pool = Executors.newFixedThreadPool(minOf(3, todo.size))
        val completion = ExecutorCompletionService<Unit>(pool)
        try {
            repeat(minOf(3, todo.size)) {
                completion.submit(java.util.concurrent.Callable {
                    while (true) {
                        scope.ensureActive()
                        val item = todo.getOrNull(cursor.getAndIncrement()) ?: break
                        try {
                            if(!push(scope, device, item, progress,id))duplicates.incrementAndGet()
                            progress.uploaded.incrementAndGet()
                        } catch (reason: Exception) {
                            scope.ensureActive()
                            if (reason is HttpFailure && reason.status == 401) throw reason
                            progress.failed.incrementAndGet()
                            firstFailure.compareAndSet(null, "${item.fingerprint.relativePath.substringAfterLast('/')} · ${reason.message ?: words("上传失败","Upload failed")}")
                        }
                    }
                })
            }
            repeat(minOf(3, todo.size)) {
                try { completion.take().get() } catch (error: ExecutionException) {
                    scope.cancel()
                    throw error.cause ?: error
                }
            }
        } finally {
            pool.shutdownNow()
        }
        return SyncReport(progress.uploaded.get()-duplicates.get(), files.size - todo.size + duplicates.get(), progress.failed.get(), firstFailure.get())
    }

    private fun push(scope: RequestScope, device: String, item: LocalMedia, progress: TransferProgress, id:String?):Boolean {
        for (attempt in 0..2) {
            try {
                return client.upload(scope, device, item.fingerprint, {
                    resolver.openInputStream(if (requireOriginal) android.provider.MediaStore.setRequireOriginal(item.uri) else item.uri) ?: throw IOException(words("无法读取原始媒体。","Cannot read original media."))
                },id) { count -> progress.bytes.addAndGet(count.toLong()) }
            } catch (error: HttpFailure) {
                if (error.status != 429 || attempt == 2) throw error
                Thread.sleep(500L * (attempt + 1))
                scope.ensureActive()
            }
        }
        throw IOException("Retry limit")
    }
}
