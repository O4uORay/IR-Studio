package app.irsync

import android.Manifest
import android.hardware.display.DisplayManager
import android.widget.ImageButton
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.ImageFormat
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.SurfaceTexture
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.ImageReader
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Size
import android.view.Gravity
import android.view.Surface
import android.view.TextureView
import android.view.View
import android.view.WindowInsets
import android.widget.FrameLayout
import android.widget.TextView
import com.google.zxing.BinaryBitmap
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader

class ScanActivity : Activity() {
    private lateinit var preview: TextureView
    private lateinit var hint: TextView
    private lateinit var flash: ImageButton
    private val displays by lazy {getSystemService(DisplayManager::class.java)}
    private val rotationListener=object:DisplayManager.DisplayListener{
        override fun onDisplayChanged(displayId:Int) { if(preview.display?.displayId==displayId) resize() }
        override fun onDisplayAdded(displayId:Int) {}
        override fun onDisplayRemoved(displayId:Int) {}
    }
    private val cameraThread = HandlerThread("ir-qr")
    private lateinit var cameraHandler: Handler
    private var current: CameraPreview? = null
    private var active = false
    // These counters belong to the camera thread. A pending open must receive
    // its callback before the callback looper can shut down.
    private var pendingOpens = 0
    private var destroying = false
    private var frameTime = 0L
    private var luma = ByteArray(0)
    private val decoder = QRCodeReader()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        cameraThread.start()
        cameraHandler = Handler(cameraThread.looper)
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        @Suppress("DEPRECATION")
        window.decorView.systemUiVisibility = View.SYSTEM_UI_FLAG_LAYOUT_STABLE or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        if (android.os.Build.VERSION.SDK_INT>=30) window.setDecorFitsSystemWindows(false)
        val root = FrameLayout(this).apply { setBackgroundColor(0xff101327.toInt()) }
        preview = TextureView(this)
        root.addView(preview, FrameLayout.LayoutParams(-1,-1))
        root.addView(Finder(this),FrameLayout.LayoutParams(-1,-1))
        val overlay=FrameLayout(this)
        overlay.setOnApplyWindowInsetsListener { v,insets ->
            @Suppress("DEPRECATION")
            val edges=if(android.os.Build.VERSION.SDK_INT>=30)
                insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                else insets.systemWindowInsets
            v.setPadding(edges.left+dip(16),edges.top+dip(12),edges.right+dip(16),edges.bottom+dip(16))
            insets
        }
        val dark=0xa612162a.toInt()
        val back=iconButton(R.drawable.ic_back,words("返回","Back"),Color.WHITE,dark){finish()}
        overlay.addView(back,FrameLayout.LayoutParams(dip(48),dip(48),Gravity.TOP or Gravity.START))
        flash=iconButton(R.drawable.ic_flash,words("打开手电筒","Turn on flashlight"),Color.WHITE,dark) {
            val operation=current ?: return@iconButton
            cameraHandler.post { operation.toggleFlash() }
        }.apply {visibility=View.GONE}
        overlay.addView(flash,FrameLayout.LayoutParams(dip(48),dip(48),Gravity.TOP or Gravity.END))
        hint=TextView(this).apply {
            text=words("将电脑上的连接码对准取景框","Line up the IR Sync code inside the frame")
            setTextColor(Color.WHITE)
            textSize=15f
            gravity=Gravity.CENTER
            setPadding(dip(16),dip(11),dip(16),dip(11))
            background=rounded(dark,18)
        }
        overlay.addView(hint,FrameLayout.LayoutParams(-2,-2,Gravity.BOTTOM or Gravity.CENTER_HORIZONTAL))
        root.addView(overlay, FrameLayout.LayoutParams(-1,-1))
        setContentView(root)
        preview.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) { open() }
            override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = resize()
            override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                stopPreview()
                cameraHandler.post { texture.release() }
                return false
            }
            override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
        }
    }

    override fun onResume() {
        super.onResume()
        active = true
        displays.registerDisplayListener(rotationListener,Handler(mainLooper))
        if (preview.isAvailable) open()
    }

    override fun onPause() {
        displays.unregisterDisplayListener(rotationListener)
        active = false
        stopPreview()
        super.onPause()
    }

    override fun onDestroy() {
        stopPreview()
        super.onDestroy()
        cameraHandler.post {
            destroying = true
            finishCameraThread()
        }
    }

    private fun finishCameraThread() {
        if (destroying && pendingOpens == 0) cameraThread.quitSafely()
    }

    private fun open() {
        if (!active || current != null) return
        val texture = preview.surfaceTexture ?: return
        if (checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            hint.text = words("未授予相机权限。请返回手动连接。","Camera unavailable. Go back to connect manually.")
            return
        }
        val operation = CameraPreview(texture)
        current = operation
        cameraHandler.post { operation.open() }
    }

    private fun stopPreview() {
        val operation = current ?: return
        current = null
        flash.visibility=View.GONE
        operation.cancelled = true
        cameraHandler.post { operation.release() }
    }

    private inner class CameraPreview(private val texture: SurfaceTexture) {
        @Volatile var cancelled = false
        var stream:Size?=null
        var orientation=0
        @Volatile var crop=0
        private var request:CaptureRequest.Builder?=null
        private var torch=false
        private var camera: CameraDevice? = null
        private var session: CameraCaptureSession? = null
        private var reader: ImageReader? = null
        private var surface: Surface? = null

        @SuppressLint("MissingPermission")
        fun open() {
            if (cancelled) return
            try {
                val manager = getSystemService(CameraManager::class.java)
                val cameras = manager.cameraIdList
                val id = cameras.firstOrNull { name ->
                    manager.getCameraCharacteristics(name).get(CameraCharacteristics.LENS_FACING) ==
                        CameraCharacteristics.LENS_FACING_BACK
                } ?: cameras.firstOrNull() ?: error("No camera")
                val info = manager.getCameraCharacteristics(id)
                val configuration = info.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                    ?: error("No camera stream configuration")
                val sizes=configuration.getOutputSizes(ImageFormat.YUV_420_888).toSet()
                val common=configuration.getOutputSizes(SurfaceTexture::class.java).filter {it in sizes}
                // Matching streams give the finder and decoder the same field of view.
                val screen=common.filter {it.width<=1280 && it.height<=960}
                    .maxByOrNull { it.width*it.height } ?: common.minBy {it.width*it.height}
                val analysis=screen
                texture.setDefaultBufferSize(screen.width, screen.height)
                runOnUiThread {
                    if (current === this) {
                        orientation=info.get(CameraCharacteristics.SENSOR_ORIENTATION) ?: 90
                        stream=screen
                        resize()
                    }
                }
                val display = Surface(texture).also { surface = it }
                val frames = ImageReader.newInstance(analysis.width, analysis.height, ImageFormat.YUV_420_888, 2)
                    .also { reader = it }
                frames.setOnImageAvailableListener({
                    if (!cancelled) detect(it, this)
                }, cameraHandler)
                frameTime = 0
                manager.openCamera(id, object : CameraDevice.StateCallback() {
                    private var opening = true

                    private fun receivedOpen() {
                        if (!opening) return
                        opening = false
                        pendingOpens--
                        finishCameraThread()
                    }

                    override fun onOpened(device: CameraDevice) {
                        receivedOpen()
                        if (cancelled) {
                            device.close()
                            return
                        }
                        camera = device
                        createSession(device, display, frames.surface, info)
                    }

                    override fun onDisconnected(device: CameraDevice) {
                        receivedOpen()
                        if (camera !== device) device.close()
                        fail(words("相机已断开。可返回手动连接。","Camera unavailable. Go back to connect manually."))
                    }

                    override fun onError(device: CameraDevice, error: Int) {
                        receivedOpen()
                        if (camera !== device) device.close()
                        fail(words("相机暂不可用。可返回手动连接。","Camera unavailable. Go back to connect manually."))
                    }
                }, cameraHandler)
                pendingOpens++
            } catch (_: Exception) {
                fail(words("无法打开相机。可返回手动连接。","Camera unavailable. Go back to connect manually."))
            }
        }

        @Suppress("DEPRECATION")
        private fun createSession(device: CameraDevice, display: Surface, frames: Surface, info: CameraCharacteristics) {
            try {
                device.createCaptureSession(listOf(display, frames), object : CameraCaptureSession.StateCallback() {
                    override fun onConfigured(capture: CameraCaptureSession) {
                        if (cancelled) {
                            capture.close()
                            return
                        }
                        try {
                            session = capture
                            val builder = device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply {
                                addTarget(display)
                                addTarget(frames)
                                val modes = info.get(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES)
                                if (modes?.contains(CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE) == true) {
                                    set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE)
                                }
                            }
                            request=builder
                            capture.setRepeatingRequest(builder.build(), null, cameraHandler)
                            if(info.get(CameraCharacteristics.FLASH_INFO_AVAILABLE)==true)runOnUiThread {
                                if(current===this@CameraPreview && !cancelled) {
                                    flash.setColorFilter(Color.WHITE)
                                    flash.contentDescription=words("打开手电筒","Turn on flashlight")
                                    flash.visibility=View.VISIBLE
                                }
                            }
                        } catch (_: Exception) {
                            fail(words("无法启动相机预览。可返回手动连接。","Camera unavailable. Go back to connect manually."))
                        }
                    }

                    override fun onConfigureFailed(capture: CameraCaptureSession) {
                        capture.close()
                        fail(words("无法创建相机预览。可返回手动连接。","Camera unavailable. Go back to connect manually."))
                    }
                }, cameraHandler)
            } catch (_: Exception) {
                fail(words("相机初始化失败。可返回手动连接。","Camera unavailable. Go back to connect manually."))
            }
        }

        fun toggleFlash(){
            if(cancelled)return
            val target=session?:return
            val builder=request?:return
            try{
                val on=!torch
                builder.set(CaptureRequest.FLASH_MODE,if(on)CaptureRequest.FLASH_MODE_TORCH else CaptureRequest.FLASH_MODE_OFF)
                target.setRepeatingRequest(builder.build(),null,cameraHandler)
                torch=on
                runOnUiThread {
                    if(current===this){
                        flash.setColorFilter(if(on)0xffffda80.toInt() else Color.WHITE)
                        flash.contentDescription=if(on)words("关闭手电筒","Turn off flashlight") else words("打开手电筒","Turn on flashlight")
                    }
                }
            }catch(_:Exception){runOnUiThread{if(current===this)flash.visibility=View.GONE}}
        }

        private fun fail(message: String) {
            cancelled = true
            release()
            runOnUiThread {
                if (current === this) { flash.visibility=View.GONE;hint.text = message }
            }
        }

        fun release() {
            session?.close()
            camera?.close()
            reader?.close()
            surface?.release()
            session = null
            camera = null
            reader = null
            surface = null
        }
    }
    private fun resize() {
        val op=current?:return
        val size=op.stream?:return
        val w=preview.width
        val h=preview.height
        if(w<=0||h<=0)return
        val rotation=when(preview.display?.rotation){
            Surface.ROTATION_90->90
            Surface.ROTATION_180->180
            Surface.ROTATION_270->270
            else->0
        }
        val fit=ScanFit.calculate(w,h,size.width,size.height,op.orientation,rotation)
        preview.setTransform(Matrix().apply {
            setScale(fit.scaleX,fit.scaleY,w/2f,h/2f)
            postRotate(fit.rotate,w/2f,h/2f)
        })
        op.crop=fit.cropSide
    }

    private fun detect(input: ImageReader, operation: CameraPreview) {
        val frame = try { input.acquireLatestImage() } catch (_: IllegalStateException) { null } ?: return
        frame.use {
            if (operation.cancelled) return
            val now = SystemClock.elapsedRealtime()
            if (now - frameTime < 125) return
            frameTime = now
            val (w, h) = it.width to it.height
            val plane = it.planes[0]
            val buffer = plane.buffer
            // Extract only the luminance plane. Row padding and stride differ across camera vendors.
            if (luma.size < w * h) luma = ByteArray(w * h)
            val rowStride = plane.rowStride
            val pixelStride = plane.pixelStride
            if ((h - 1) * rowStride + (w - 1) * pixelStride >= buffer.limit()) return
            for (y in 0 until h) {
                if (pixelStride == 1) {
                    buffer.position(y * rowStride)
                    buffer.get(luma, y * w, w)
                } else {
                    for (x in 0 until w) luma[y * w + x] = buffer.get(y * rowStride + x * pixelStride)
                }
            }
            val text = try {
                val side=operation.crop.coerceAtMost(minOf(w,h))
                if(side<1)return
                val source=PlanarYUVLuminanceSource(luma,w,h,(w-side)/2,(h-side)/2,side,side,false)
                decoder.decode(BinaryBitmap(HybridBinarizer(source))).text
            } catch (_: ReaderException) { return }
            try {
                Endpoint.parseQr(text)
            } catch (_: IllegalArgumentException) {
                runOnUiThread { if (current === operation) hint.text = words("这不是 IR Sync 连接码。请扫描电脑端显示的二维码。","Scan the IR Sync code shown on your PC.") }
                return
            }
            operation.cancelled = true
            runOnUiThread {
                if (current !== operation) return@runOnUiThread
                setResult(RESULT_OK, Intent().putExtra("qr", text))
                finish()
            }
        }
    }

    private fun dip(value: Int) = (value * resources.displayMetrics.density).toInt()

    private inner class Finder(context: Activity) : View(context) {
        private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
        override fun onDraw(canvas: Canvas) {
            super.onDraw(canvas)
            val side = ScanFit.side(width,height)
            val box = RectF((width - side) / 2, (height - side) / 2, (width + side) / 2, (height + side) / 2)
            val shade = android.graphics.Path().apply {
                fillType = android.graphics.Path.FillType.EVEN_ODD
                addRect(0f, 0f, width.toFloat(), height.toFloat(), android.graphics.Path.Direction.CW)
                addRoundRect(box, dip(22).toFloat(), dip(22).toFloat(), android.graphics.Path.Direction.CW)
            }
            paint.color = 0x8310152b.toInt()
            paint.style = Paint.Style.FILL
            canvas.drawPath(shade, paint)
            paint.color = 0xffe6f5ec.toInt()
            paint.strokeWidth = dip(3).toFloat()
            paint.style = Paint.Style.STROKE
            paint.strokeCap=Paint.Cap.ROUND
            val r=dip(22).toFloat()
            val end=minOf(side*.22f,dip(42).toFloat())
            val corner=android.graphics.Path().apply{
                moveTo(0f,end);lineTo(0f,r)
                arcTo(RectF(0f,0f,r*2,r*2),180f,90f,false);lineTo(end,0f)
            }
            canvas.save()
            repeat(4){
                canvas.save()
                canvas.translate(box.left,box.top)
                canvas.drawPath(corner,paint)
                canvas.restore()
                canvas.rotate(90f,box.centerX(),box.centerY())
            }
            canvas.restore()
        }
    }
}
