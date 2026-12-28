package app.irsync

import android.Manifest
import android.app.AlertDialog
import android.graphics.Bitmap
import android.widget.ImageView
import android.widget.ImageButton
import android.graphics.drawable.StateListDrawable
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.text.InputType
import android.text.TextUtils
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.inputmethod.InputMethodManager
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.TextView
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.util.Locale
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.Executors

@Suppress("DEPRECATION")
class MainActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private lateinit var selected: MediaSelection
    private var resumeFolder: String? = null
    private data class Rotation(val selection: MediaSelection, val folder: String?, val peer: Endpoint?, val pc: Pc?)
    private var albums = emptyList<Album>()
    private var catalogSignal: CancellationSignal? = null
    private var endpoint: Endpoint? = null
    private var pc: Pc? = null
    private var connection: RequestScope? = null
    private var transfer: RequestScope? = null
    private var destroyed = false
    private var scanning = false
    private var omitted = 0
    private var scanError: String? = null
    private var result: String? = null
    private var transferProgress: TransferProgress? = null
    private var lastBytes = 0L
    private var lastTick = 0L
    private var shownRate = 0.0

    private lateinit var palette: Palette
    private lateinit var status: TextView
    private lateinit var pcName: TextView
    private lateinit var scanQr: Button
    private lateinit var manual: Button
    private lateinit var albumsNotice: TextView
    private lateinit var permissions: Button
    private lateinit var originalPermission: Button
    private lateinit var refresh: ImageButton
    private lateinit var all: Button
    private lateinit var footerLabel: TextView
    private lateinit var action: Button
    private lateinit var progress: ProgressBar
    private lateinit var adapter: AlbumAdapter
    private lateinit var device: String

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
        palette = if (night) Palette(0xff151727,0xff22263a,0xfff2f5ff,0xffbac4df,0xff393e56,0xffb9c5ff,0xff17214f,0xff333850)
        else Palette(0xfff7f8fe,0xffffffff,0xff1b213f,0xff536080,0xffe2e7f4,0xff4559bc,0xffffffff,0xffe8ecf9)
        window.statusBarColor = if (Build.VERSION.SDK_INT >= 30) Color.TRANSPARENT else palette.paper
        window.navigationBarColor = if (Build.VERSION.SDK_INT >= 30) Color.TRANSPARENT else palette.paper
        val rotation=lastNonConfigurationInstance as? Rotation
        selected=rotation?.selection ?: MediaSelection()
        resumeFolder=rotation?.folder
        endpoint=rotation?.peer
        pc=rotation?.pc
        val settings = getSharedPreferences("ir-sync-device", Context.MODE_PRIVATE)
        device = settings.getString("device", null) ?: UUID.randomUUID().toString().also {
            settings.edit().putString("device", it).apply()
        }
        setContentView(content())
        if (Build.VERSION.SDK_INT >= 30) {
            window.setDecorFitsSystemWindows(false)
            val light = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS or WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
            window.decorView.windowInsetsController?.setSystemBarsAppearance(if (night) 0 else light, light)
        } else {
            window.decorView.systemUiVisibility = if (night) 0 else
                View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR or View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR
        }
        paintConnection()
        scanCatalog()
    }

    // Large selections must not cross Binder via savedInstanceState.
    override fun onRetainNonConfigurationInstance(): Any =
        Rotation(selected,currentAlbum?.path,endpoint,pc)

    private var visibleAlbums = emptyList<Album>()
    private lateinit var search: EditText
    private lateinit var list: ListView
    private lateinit var details: ImageButton
    private lateinit var albumCount: TextView
    private val covers = Executors.newFixedThreadPool(2)
    private val images = object : android.util.LruCache<String, Bitmap>(16 * 1024 * 1024) {
        override fun sizeOf(key:String,value:Bitmap)=value.allocationByteCount
    }
    private val loads = mutableMapOf<ImageView, CancellationSignal>()

    private fun content(): View {
        val root = column().apply {
            setBackgroundColor(palette.paper)
            setPadding(dp(18),dp(8),dp(18),dp(10))
            if (Build.VERSION.SDK_INT >= 30) setOnApplyWindowInsetsListener { view, insets ->
                val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                val ime = insets.getInsets(WindowInsets.Type.ime())
                view.setPadding(dp(18)+bars.left,dp(8)+bars.top,dp(18)+bars.right,dp(10)+maxOf(bars.bottom,ime.bottom))
                insets
            }
        }
        val brand = row()
        brand.addView(ImageView(this).apply {
            setImageResource(R.drawable.brand)
            setColorFilter(palette.ink)
        },linear(dp(32),dp(30)))
        brand.addView(text("IR Sync",21,palette.ink,true),LinearLayout.LayoutParams(0,-2,1f).apply {leftMargin=dp(9)})
        refresh = iconButton(R.drawable.ic_refresh,words("刷新相册","Refresh albums"),palette.ink,Color.TRANSPARENT) { scanCatalog() }
        brand.addView(refresh,linear(dp(46),dp(46)))
        root.addView(brand,linear(-1,-2,bottom=6))

        val header = column()
        val card = SyncHeader(this, resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES)
        card.setPadding(dp(16),dp(13),dp(16),dp(14))
        val line = row()
        line.addView(ImageView(this).apply {
            setImageResource(R.drawable.ic_desktop)
            setColorFilter(palette.ink)
            background = rounded(0x55ffffff,14)
            setPadding(dp(9),dp(9),dp(9),dp(9))
        },linear(dp(43),dp(43)))
        val labels = column()
        status = text("",13,palette.muted)
        pcName = text("",17,palette.ink,true).apply {maxLines=1;ellipsize=TextUtils.TruncateAt.END}
        labels.addView(pcName)
        labels.addView(status,linear(-1,-2,top=2))
        line.addView(labels, LinearLayout.LayoutParams(0,-2,1f).apply {leftMargin=dp(12)})
        details = iconButton(R.drawable.ic_info, words("连接详情","Connection details"),palette.ink,Color.TRANSPARENT) {
            val peer = pc ?: return@iconButton
            AlertDialog.Builder(this).setTitle(peer.name)
                .setMessage(endpoint?.address.orEmpty()+"\n\n"+words("电脑保存位置","Destination")+"\n"+peer.directory)
                .setPositiveButton(android.R.string.ok,null).show()
        }
        line.addView(details,linear(dp(44),dp(44)))
        card.addView(line)
        scanQr = button("",true) { openScanner() }.apply {
            val icon=getDrawable(R.drawable.ic_qr)!!.mutate()
            icon.setTint(palette.onAccent)
            icon.setBounds(0,0,dp(18),dp(18))
            setCompoundDrawables(icon,null,null,null)
            compoundDrawablePadding=dp(5)
        }
        manual=button(words("手动连接","Manual"),false) { manualEntry() }
        val buttons=row()
        buttons.addView(scanQr,LinearLayout.LayoutParams(0,-2,1.35f))
        buttons.addView(manual,LinearLayout.LayoutParams(0,-2,1f).apply {leftMargin=dp(9)})
        card.addView(buttons,linear(-1,-2,top=12))
        header.addView(card,linear(-1,-2,bottom=9))

        val albumHeader=row()
        albumCount=text("",18,palette.ink,true).apply {maxLines=1;ellipsize=TextUtils.TruncateAt.END}
        albumHeader.addView(albumCount, LinearLayout.LayoutParams(0,-2,1f))
        all=button("",false) {
            selected.toggle(visibleAlbums)
            selectionChanged()
        }.apply { background=rounded(Color.TRANSPARENT,12);setTextColor(ColorStateList(
              arrayOf(intArrayOf(-android.R.attr.state_enabled),intArrayOf()),intArrayOf(palette.muted,palette.accent))) }
        albumHeader.addView(all,linear(-2,-2))
        header.addView(albumHeader)
        val searchBar=row().apply {background=shape(palette.surface,14);setPadding(dp(12),0,0,0)}
        searchBar.addView(ImageView(this).apply {setImageResource(R.drawable.ic_search);setColorFilter(palette.muted)},linear(dp(20),dp(20)))
        search=field(words("搜索相册或路径","Search albums or paths"),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS).apply {
            background=null
            imeOptions=android.view.inputmethod.EditorInfo.IME_ACTION_SEARCH
            setOnEditorActionListener { _,_,_ -> dismissIme();true }
        }
        searchBar.addView(search,LinearLayout.LayoutParams(0,dp(46),1f))
        val clear=iconButton(R.drawable.ic_close,words("清空搜索","Clear search"),palette.muted,Color.TRANSPARENT){search.text.clear()}.apply {visibility=View.INVISIBLE}
        searchBar.addView(clear,linear(dp(44),dp(44)))
        header.addView(searchBar,linear(-1,-2,bottom=5))
        albumsNotice=text("",12,palette.muted)
        header.addView(albumsNotice,linear(-1,-2,top=3,bottom=5))
        permissions=button(words("选择照片与视频","Choose photos and videos"),false){requestMedia()}
        originalPermission=button(words("可选 · 保留照片位置信息","Optional · Include photo locations"),false){
            requestPermissions(arrayOf(Manifest.permission.ACCESS_MEDIA_LOCATION),ORIGINAL_PERMISSION)
        }
        header.addView(permissions,linear(-1,-2,bottom=6))
        header.addView(originalPermission,linear(-1,-2,bottom=6))

        adapter=AlbumAdapter()
        list=ListView(this).apply {
            divider=null
            clipToPadding=false
            isVerticalScrollBarEnabled=false
            setItemsCanFocus(true)
            addHeaderView(header,null,false)
            adapter=this@MainActivity.adapter
            setOnItemClickListener { _,_,position,_ ->
                visibleAlbums.getOrNull(position-headerViewsCount)?.let(::enterAlbum)
            }
            setOnScrollListener(object:android.widget.AbsListView.OnScrollListener {
                override fun onScroll(v:android.widget.AbsListView?,start:Int,shown:Int,total:Int) {}
                override fun onScrollStateChanged(v:android.widget.AbsListView?,state:Int) {
                    if(state==android.widget.AbsListView.OnScrollListener.SCROLL_STATE_TOUCH_SCROLL) dismissIme()
                }
            })
        }
        root.addView(list,LinearLayout.LayoutParams(-1,0,1f))
        detailPage=createDetail()
        root.addView(detailPage,LinearLayout.LayoutParams(-1,0,1f))
        root.isFocusableInTouchMode=true
        root.requestFocus()
        search.addTextChangedListener(object:android.text.TextWatcher {
            override fun beforeTextChanged(s:CharSequence?,start:Int,count:Int,after:Int){}
            override fun onTextChanged(s:CharSequence?,start:Int,before:Int,count:Int){}
            override fun afterTextChanged(s:android.text.Editable?){
                clear.visibility=if(s.isNullOrEmpty())View.INVISIBLE else View.VISIBLE
                paintAlbums()
            }
        })
        val footer=column().apply {setPadding(0,dp(9),0,0)}
        footerLabel=text("",13,palette.muted).apply {gravity=Gravity.CENTER;maxLines=3;ellipsize=TextUtils.TruncateAt.END}
        footer.addView(footerLabel,linear(-1,-2,bottom=8))
        progress=ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal).apply {
            max=1000
            progressTintList=ColorStateList.valueOf(palette.accent)
            progressBackgroundTintList=ColorStateList.valueOf(palette.quiet)
            visibility=View.GONE
        }
        footer.addView(progress,linear(-1,dp(6),bottom=7))
        action=button("",true){if(transfer==null)startSync() else cancelSync()}.apply {textSize=16f;minimumHeight=dp(52)}
        footer.addView(action,linear(-1,-2))
        root.addView(footer,linear(-1,-2))
        return root
    }

    private fun dismissIme(){
        getSystemService(InputMethodManager::class.java).hideSoftInputFromWindow(search.windowToken,0)
        search.clearFocus()
    }

    private fun manualEntry(){
        val fields=column().apply {setPadding(dp(22),dp(12),dp(22),0)}
        val address=field(words("电脑 IP 地址","PC IP address"),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
        val port=field(words("端口","Port"),InputType.TYPE_CLASS_NUMBER)
        val token=field(words("会话令牌","Session token"),InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        token.isSaveEnabled=false
        token.importantForAutofill=View.IMPORTANT_FOR_AUTOFILL_NO
        for (v in listOf(address,port,token))fields.addView(v,linear(-1,dp(48),bottom=8))
        val dialog=AlertDialog.Builder(this).setTitle(words("手动连接","Connect manually"))
            .setView(android.widget.ScrollView(this).apply {addView(fields)})
            .setNegativeButton(android.R.string.cancel,null).setPositiveButton(words("连接","Connect"),null).show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            try {
                val next=Endpoint.fromInput(address.text.toString(),port.text.toString(),token.text.toString())
                token.text.clear()
                dialog.dismiss()
                connect(next)
            } catch(reason:IllegalArgumentException){
                val target=if(reason.message?.contains("IPv4")==true)address else if(reason.message?.contains("65535")==true)port else token
                target.requestFocus()
                target.error=reason.message
            }
        }
    }

    private fun openScanner() {
        if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            startActivityForResult(Intent(this, ScanActivity::class.java), QR_RESULT)
        } else requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_PERMISSION)
    }

    override fun onActivityResult(request: Int, status: Int, data: Intent?) {
        super.onActivityResult(request, status, data)
        if (request == QR_RESULT && status == RESULT_OK) {
            try { connect(Endpoint.parseQr(data?.getStringExtra("qr").orEmpty())) }
            catch (reason: IllegalArgumentException) { this.status.text = reason.message }
        }
    }

    private fun connect(next: Endpoint) {
        connection?.cancel()
        val scope = RequestScope()
        connection = scope
        endpoint = null
        pc = null
        result = null
        paintConnection()
        updateFooter()
        io.execute {
            val response = runCatching { PcClient(next).ping(scope) }
            main.post {
                if (destroyed || connection !== scope) return@post
                connection = null
                response.onSuccess { peer -> endpoint = next; pc = peer }
                paintConnection()
                response.exceptionOrNull()?.let { status.text = describe(it) }
                updateFooter()
            }
        }
    }

    private fun paintConnection() {
        val connected = pc
        status.text = when {
            connection!=null -> words("正在验证连接…","Connecting…")
            connected!=null -> words("●  已连接","●  Connected")
            else -> words("手机和电脑需在同一局域网","Use the same Wi-Fi network")
        }
        status.setTextColor(if(connected!=null)palette.accent else palette.muted)
        pcName.text=connected?.name ?: words("连接 IR Studio","Connect to IR Studio")
        details.visibility=if(connected==null)View.GONE else View.VISIBLE
        scanQr.text=if(connected==null)words("扫码连接","Scan QR code") else words("切换电脑","Switch PC")
        scanQr.isEnabled = transfer == null && connection == null
        manual.isEnabled = scanQr.isEnabled
    }

    private fun has(permission: String): Boolean = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    private fun mediaAllowed(): Boolean = when {
        Build.VERSION.SDK_INT >= 34 && has(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) -> true
        Build.VERSION.SDK_INT >= 33 -> has(Manifest.permission.READ_MEDIA_IMAGES) || has(Manifest.permission.READ_MEDIA_VIDEO)
        else -> has(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    private fun fullMediaAccess(): Boolean = if (Build.VERSION.SDK_INT >= 33) {
        has(Manifest.permission.READ_MEDIA_IMAGES) && has(Manifest.permission.READ_MEDIA_VIDEO)
    } else mediaAllowed()

    private fun requestMedia() {
        val permissions = when {
            Build.VERSION.SDK_INT >= 34 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES,
                Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
            Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO)
            else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
        }
        requestPermissions(permissions, MEDIA_PERMISSION)
    }

    override fun onRequestPermissionsResult(request: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(request, permissions, results)
        when (request) {
            CAMERA_PERMISSION -> if (has(Manifest.permission.CAMERA)) openScanner()
                else status.text = words("相机未授权，可手动输入连接信息。","Camera permission denied. Connect manually.")
            MEDIA_PERMISSION, ORIGINAL_PERMISSION -> scanCatalog()
        }
    }

    private fun scanCatalog() {
        if (transfer != null) return
        result=null
        catalogSignal?.cancel()
        releaseCovers()
        if (!mediaAllowed()) {
            scanning = false
            albums = emptyList()
            selected.clear()
            if(currentAlbum!=null)leaveAlbum()
            scanError = null
            paintAlbums()
            return
        }
        val signal = CancellationSignal()
        catalogSignal = signal
        scanning = true
        scanError = null
        paintAlbums()
        io.execute {
            val loaded = runCatching { MediaCatalog.read(contentResolver, signal) }
            main.post {
                if (destroyed || catalogSignal !== signal || signal.isCanceled) return@post
                catalogSignal = null
                scanning = false
                loaded.onSuccess { catalog ->
                    albums = catalog.albums
                    omitted = catalog.omitted
                    selected.retain(albums)
                    val path=currentAlbum?.path ?: resumeFolder
                    resumeFolder=null
                    if(path!=null) {
                        val item=albums.find { it.path==path }
                        if(item!=null)enterAlbum(item) else leaveAlbum()
                    }
                }.onFailure { albums=emptyList(); selected.clear(); leaveAlbum(); scanError=words("相册暂时无法读取。","Cannot read albums right now.") }
                paintAlbums()
            }
        }
    }

    private fun paintAlbums() {
        val allowed=mediaAllowed()
        visibleAlbums=filterAlbums(albums,search.text.toString())
        val count=visibleAlbums.size
        albumCount.text=words("相册 · $count","Albums · $count")
        val limited=!fullMediaAccess()
        val info=when{
            scanning -> words("正在读取相册…","Reading albums…")
            scanError!=null -> scanError.orEmpty()
            !allowed -> words("选择允许 IR Sync 读取的照片和视频。","Choose photos and videos to share with IR Sync.")
            albums.isEmpty() -> words("没有可以同步的相册。","No albums available.")
            count==0 -> words("没有匹配的相册","No matching albums")
            else -> listOfNotNull(
                if(limited)words("仅显示已授权内容","Limited access") else null,
                if(omitted>0)words("已跳过 $omitted 项","$omitted skipped") else null
            ).joinToString("  ·  ")
        }
        albumsNotice.text=info
        albumsNotice.visibility=if(info.isEmpty())View.GONE else View.VISIBLE
        permissions.visibility=if(!allowed||limited) View.VISIBLE else View.GONE
        originalPermission.visibility=if(allowed&&!limited&&!has(Manifest.permission.ACCESS_MEDIA_LOCATION))View.VISIBLE else View.GONE
        permissions.isEnabled=transfer==null
        originalPermission.isEnabled=transfer==null
        refresh.isEnabled=transfer==null&&!scanning
        refresh.alpha=if(refresh.isEnabled)1f else .45f
        selectionChanged(false)
    }

    private fun toggle(item:Album) {
        if(transfer!=null || scanning)return
        selected.toggle(item)
        selectionChanged()
    }

    private fun selectionChanged(clearResult:Boolean=true){
        if(clearResult)result=null
        all.isEnabled=transfer==null&&visibleAlbums.isNotEmpty()&&!scanning
        val clear=visibleAlbums.isNotEmpty()&&visibleAlbums.all(selected::full)
        all.text=when {
            search.text.isNotBlank() -> if(clear)words("取消匹配项","Clear matches") else words("全选匹配项","Select matches")
            clear -> words("取消全选","Deselect all")
            else -> words("全选","Select all")
        }
        adapter.notifyDataSetChanged()
        updateDetail()
        updateFooter()
    }

    private fun startSync() {
        val target = endpoint ?: return
        dismissIme()
        val files = selected.files(albums)
        if (files.isEmpty() || connection != null || scanning) return
        val scope = RequestScope()
        val state = TransferProgress()
        transfer = scope
        window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        result = null
        transferProgress = state
        lastTick = SystemClock.elapsedRealtime()
        lastBytes = 0
        shownRate = 0.0
        paintConnection()
        paintAlbums()
        main.post(paintTick)
        val original = has(Manifest.permission.ACCESS_MEDIA_LOCATION)
        io.execute {
            val report = runCatching { SyncEngine(contentResolver, PcClient(target), original).sync(scope, device, files, state) }
            main.post {
                if (destroyed || transfer !== scope) return@post
                transfer = null
                window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                transferProgress = null
                main.removeCallbacks(paintTick)
                result = report.fold({ summary ->
                    words("已传 ${summary.uploaded} 项，已存在 ${summary.existing} 项","Sent: ${summary.uploaded} · Already present: ${summary.existing}") +
                        if (summary.failed > 0) words("，失败 ${summary.failed} 项\n${summary.firstFailure}"," · Failed: ${summary.failed}\n${summary.firstFailure}") else ""
                }, { reason ->
                    if (reason is HttpFailure && reason.status == 401) { endpoint = null; pc = null }
                    if (reason is CancellationException || reason is InterruptedException) words("已取消，电脑保留已接收的完整文件。","Canceled. Completed files remain on the PC.")
                    else describe(reason)
                })
                paintConnection()
                paintAlbums()
            }
        }
    }

    private fun cancelSync() {
        transfer?.cancel()
        updateFooter()
    }

    private val paintTick = object : Runnable {
        override fun run() {
            if (transfer == null || destroyed) return
            val state = transferProgress ?: return
            val bytes = state.bytes.get()
            val now = SystemClock.elapsedRealtime()
            val span = (now - lastTick).coerceAtLeast(1)
            shownRate = (bytes - lastBytes) * 1000.0 / span
            lastTick = now
            lastBytes = bytes
            updateFooter()
            main.postDelayed(this, 350)
        }
    }

    private fun updateFooter() {
        val state = transferProgress
        val current = transfer
        progress.visibility = if (current == null) View.GONE else View.VISIBLE
        if (current != null && state != null) {
            action.text = if (current.cancelled) words("正在停止…","Stopping…") else words("取消同步","Cancel sync")
            action.isEnabled = !current.cancelled
            if (state.sending) {
                val done = state.uploaded.get()
                val errors = state.failed.get()
                val rate = String.format(Locale.ROOT, "%.1f MB/s", shownRate / 1_000_000)
                footerLabel.text = words("已传 $done / ${state.total} · $rate","Sent $done / ${state.total} · $rate") + if (errors > 0) words(" · 失败 $errors"," · Failed: $errors") else ""
                progress.progress = if (state.total > 0) (1000.0 * (done + errors) / state.total).toInt() else 1000
            } else {
                footerLabel.text = words("正在核对增量  ${state.checked} / ${state.examined}","Checking ${state.checked} / ${state.examined}")
                progress.progress = if (state.examined > 0) 1000 * state.checked / state.examined else 0
            }
            return
        }
        val n=selected.size
        val size=formatBytes(selected.bytes)
        val folders=selected.albumCount
        footerLabel.text = result ?: if(n==0)
            words("点相册选图，勾选右侧可选整册","Open an album or tick it to select all")
        else words("共选 $n 项 · $size · $folders 个相册","$n selected · $size · Albums $folders")
        action.text = if(pc==null)words("请先连接电脑","Connect a PC first") else words("开始增量同步","Start incremental sync")
        action.isEnabled = pc != null && n>0 && !scanning && connection==null
    }

    override fun onResume() {
        super.onResume()
        if (!scanning && transfer == null && (!mediaAllowed() || Build.VERSION.SDK_INT >= 34 && !fullMediaAccess())) scanCatalog()
    }

    override fun onStop() {
        super.onStop()
        transfer?.cancel()
    }

    override fun onDestroy() {
        destroyed = true
        connection?.cancel()
        transfer?.cancel()
        catalogSignal?.cancel()
        main.removeCallbacksAndMessages(null)
        releaseCovers()
        covers.shutdownNow()
        io.shutdownNow()
        super.onDestroy()
    }

    private fun describe(reason: Throwable): String = when (reason) {
        is HttpFailure -> reason.message.orEmpty()
        is SocketTimeoutException -> words("连接电脑超时，请核对局域网和接收状态。","Timed out. Check Wi-Fi and PC receiving status.")
        is ConnectException -> words("无法连接电脑，请确认电脑仍在等待接收。","Cannot connect. Check that the PC is receiving.")
        is SecurityException -> words("当前授权无法读取此媒体。","Media access denied.")
        else -> words("同步暂时无法完成，请检查电脑连接和相册权限。","Check the PC connection and media permissions.")
    }

    private var currentAlbum: Album? = null
    private lateinit var detailPage: LinearLayout
    private lateinit var detailTitle: TextView
    private lateinit var detailSummary: TextView
    private lateinit var selectAlbum: Button
    private lateinit var grid: android.widget.GridView
    private var visibleFiles = emptyList<LocalMedia>()
    private val tiles = MediaTiles()

    private fun createDetail(): LinearLayout {
        val pane = column()
        val nav = row()
        nav.addView(button(words("‹ 相册","‹ Albums"),false){leaveAlbum()})
        detailTitle=text("",17,palette.ink,true).apply {
            maxLines=1; ellipsize=TextUtils.TruncateAt.END
        }
        nav.addView(detailTitle,LinearLayout.LayoutParams(0,-2,1f).apply {leftMargin=dp(12)})
        selectAlbum=button("",false){ if(transfer==null)currentAlbum?.let { toggle(it) } }
        nav.addView(selectAlbum)
        pane.addView(nav)
        detailSummary=text("",13,palette.muted)
        pane.addView(detailSummary,linear(-1,-2,top=10,bottom=12))
        grid=android.widget.GridView(this).apply {
            numColumns=android.widget.GridView.AUTO_FIT
            columnWidth=dp(98)
            stretchMode=android.widget.GridView.STRETCH_COLUMN_WIDTH
            horizontalSpacing=dp(5)
            verticalSpacing=dp(5)
            adapter=tiles
            setRecyclerListener { tile -> (tile as? MediaTile)?.unbind() }
        }
        pane.addView(grid,LinearLayout.LayoutParams(-1,0,1f))
        pane.visibility=View.GONE
        return pane
    }

    private fun enterAlbum(item: Album) {
        if (transfer!=null || scanning) return
        dismissIme()
        list.visibility=View.GONE
        detailPage.visibility=View.VISIBLE
        refresh.visibility=View.GONE
        showFiles(item)
        grid.setSelection(0)
    }

    private fun showFiles(item: Album) {
        currentAlbum=item
        visibleFiles=item.files.sortedByDescending { it.fingerprint.mtime }
        detailTitle.text=item.name
        updateDetail()
    }

    private fun updateDetail() {
        val item=currentAlbum ?: return
        val n=selected.count(item.path)
        val total=item.files.size
        detailSummary.text=words("本相册已选 $n / $total 项","$n of $total selected in this album")
        selectAlbum.text=if(selected.full(item))words("取消全选","Deselect all")else words("全选","Select all")
        selectAlbum.isEnabled=transfer==null && !scanning
        tiles.notifyDataSetChanged()
    }

    private fun leaveAlbum() {
        currentAlbum=null
        visibleFiles=emptyList()
        tiles.notifyDataSetChanged()
        detailPage.visibility=View.GONE
        refresh.visibility=View.VISIBLE
        list.visibility=View.VISIBLE
        selectionChanged(false)
    }

    override fun onBackPressed() {
        if(currentAlbum!=null) leaveAlbum() else super.onBackPressed()
    }

    private inner class MediaTile: android.widget.FrameLayout(this@MainActivity) {
        private val image=ImageView(context).apply {
            scaleType=ImageView.ScaleType.CENTER_CROP
            setBackgroundColor(palette.quiet)
        }
        private val shade=View(context)
        private val check=text("",16,Color.WHITE,true).apply { gravity=Gravity.CENTER }
        private val video=text("▶",12,Color.WHITE).apply {
            gravity=Gravity.CENTER; background=this@MainActivity.rounded(0x99000000.toInt(),6)
        }
        init {
            clipToOutline=true
            background=this@MainActivity.rounded(palette.quiet,10)
            addView(image, LayoutParams(-1,-1))
            addView(shade, LayoutParams(-1,-1))
            addView(check, LayoutParams(dp(25),dp(25),Gravity.END or Gravity.TOP).apply {
                topMargin=dp(6);marginEnd=dp(6)
            })
            addView(video, LayoutParams(dp(26),dp(21),Gravity.START or Gravity.BOTTOM).apply {
                bottomMargin=dp(6);marginStart=dp(6)
            })
            isFocusable=true
        }
        override fun onMeasure(widthSpec:Int,heightSpec:Int) {
            super.onMeasure(widthSpec,MeasureSpec.makeMeasureSpec(MeasureSpec.getSize(widthSpec),MeasureSpec.EXACTLY))
        }
        fun unbind(){
            loads.remove(image)?.cancel()
            image.tag=null
            image.setImageDrawable(null)
        }
        fun bind(file:LocalMedia) {
            val f=file.fingerprint
            val picked=f in selected
            isSelected=picked
            isEnabled=transfer==null && !scanning
            shade.background=GradientDrawable().apply {
                cornerRadius=dp(10).toFloat()
                setColor(if(picked)0x364559bc else Color.TRANSPARENT)
                if(picked)setStroke(dp(3),palette.accent)
            }
            check.background=GradientDrawable().apply {
                shape=GradientDrawable.OVAL
                setColor(if(picked)palette.accent else 0x65000000)
                setStroke(dp(2),Color.WHITE)
            }
            check.text=if(picked)"✓" else ""
            check.setTextColor(palette.onAccent)
            video.visibility=if(file.uri.pathSegments.contains("video"))View.VISIBLE else View.GONE
            contentDescription=f.relativePath.substringAfterLast('/')+", "+
                if(picked)words("已选","Selected")else words("未选","Not selected")
            setOnClickListener {
                if(transfer==null && !scanning){
                    selected.set(f,f !in selected)
                    selectionChanged()
                }
            }
            loadImage(image,file,dp(125).coerceIn(160,384))
        }
    }
    private inner class MediaTiles: BaseAdapter() {
        override fun getCount()=visibleFiles.size
        override fun getItem(position:Int)=visibleFiles[position]
        override fun getItemId(position:Int)=position.toLong()
        override fun getView(position:Int,convert:View?,parent:ViewGroup):View =
            (convert as? MediaTile ?: MediaTile()).apply { bind(getItem(position)) }
    }

    private fun releaseCovers(){
        loads.values.forEach { it.cancel() }
        loads.clear()
        images.evictAll()
    }

    private fun loadImage(image:ImageView,media:LocalMedia,edge:Int) {
        val key=media.uri.toString()+":"+media.fingerprint.mtime+":"+edge
        if (image.tag==key && (loads.containsKey(image)||images[key]!=null))return
        loads.remove(image)?.cancel()
        image.tag=key
        image.setPadding(0,0,0,0)
        image.clearColorFilter()
        images[key]?.let { image.setImageBitmap(it);return }
        image.setImageResource(R.drawable.ic_image)
        image.setColorFilter(palette.accent)
        image.setPadding(dp(13),dp(13),dp(13),dp(13))
        val signal=CancellationSignal()
        loads[image]=signal
        covers.execute {
            if(signal.isCanceled)return@execute
            val bmp=try { contentResolver.loadThumbnail(media.uri,android.util.Size(edge,edge),signal) }
                catch (_:Exception){null}
            main.post {
                if(destroyed||signal.isCanceled||loads[image]!==signal)return@post
                loads.remove(image)
                if(bmp!=null){
                    images.put(key,bmp)
                    image.clearColorFilter()
                    image.setPadding(0,0,0,0)
                    image.setImageBitmap(bmp)
                }
            }
        }
    }

    private inner class AlbumRow:LinearLayout(this@MainActivity) {
        val cover=ImageView(context).apply {
            scaleType=ImageView.ScaleType.CENTER_CROP
            background=shape(palette.quiet,12)
            clipToOutline=true
        }
        val name=text("",16,palette.ink,true).apply{maxLines=1;ellipsize=TextUtils.TruncateAt.END}
        val meta=text("",12,palette.muted).apply{maxLines=1;ellipsize=TextUtils.TruncateAt.END}
        val check=CheckBox(context).apply{
            isFocusable=true;isClickable=true
            buttonTintList=ColorStateList(arrayOf(intArrayOf(android.R.attr.state_checked),intArrayOf()),intArrayOf(palette.accent,palette.muted))
        }
        init{
            orientation=HORIZONTAL
            gravity=Gravity.CENTER_VERTICAL
            setPadding(dp(5),dp(9),dp(4),dp(9))
            addView(cover,linear(dp(49),dp(49)))
            val titles=column()
            titles.addView(name)
            titles.addView(meta,linear(-1,-2,top=3))
            addView(titles,LinearLayout.LayoutParams(0,-2,1f).apply{leftMargin=dp(12)})
            addView(check,linear(dp(48),dp(48),left=5))
            background=RippleDrawable(ColorStateList.valueOf(0x225b6cd2),null,shape(Color.WHITE,14))
        }
        fun bind(item:Album) {
            name.text=item.name
            val count=item.files.size
            val dir=item.path.substringBefore('/').takeIf {it!=item.name}
            meta.text=listOfNotNull(words("$count 项",if(count==1)"1 item" else "$count items"),formatBytes(item.bytes),dir).joinToString("  ·  ")
            val n=selected.count(item.path)
            val chosen=selected.full(item)
            if(n>0)meta.text=words("已选 $n / $count 项","$n / $count selected")+"  ·  "+formatBytes(item.bytes)
            check.isChecked=chosen
            check.isEnabled=transfer==null && !scanning
            check.contentDescription=if(chosen)words("取消选择整册","Deselect album") else words("选择整册","Select album")
            check.setOnClickListener { toggle(item) }
            name.setTextColor(if(n>0)palette.accent else palette.ink)
            contentDescription=item.name+", "+meta.text
            setOnClickListener {enterAlbum(item)}
            setOnLongClickListener {
                AlertDialog.Builder(this@MainActivity).setTitle(item.name).setMessage(item.path+"\n"+meta.text)
                    .setPositiveButton(android.R.string.ok,null).show()
                true
            }
            item.cover?.let { loadImage(cover,it,dp(50).coerceAtMost(192)) }
        }
    }
    private inner class AlbumAdapter : BaseAdapter(){
        override fun getCount()=visibleAlbums.size
        override fun getItem(position:Int)=visibleAlbums[position]
        override fun getItemId(position:Int)=position.toLong()
        override fun getView(position:Int,convert:View?,parent:ViewGroup):View =
            (convert as? AlbumRow ?: AlbumRow()).apply {bind(getItem(position))}
    }

    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
    private fun dp(number: Int) = (number * resources.displayMetrics.density + .5f).toInt()
    private fun linear(width: Int, height: Int, top: Int = 0, left: Int = 0, bottom: Int = 0) =
        LinearLayout.LayoutParams(width, height).apply {
            leftMargin = dp(left)
            topMargin = dp(top)
            bottomMargin = dp(bottom)
        }
    private fun text(label: String, size: Int, color: Int, bold: Boolean = false) = TextView(this).apply {
        text = label
        setTextSize(size.toFloat())
        setTextColor(color)
        if (bold) typeface = Typeface.create("sans-serif-medium", Typeface.NORMAL)
    }
    private fun button(label: String, filled: Boolean, action: () -> Unit) = Button(this).apply {
        text = label
        textSize = 13f
        isAllCaps = false
        minimumWidth = 0
        minWidth = 0
        minHeight = dp(48)
        minimumHeight=dp(48)
        stateListAnimator=null
        elevation=0f
        setPadding(dp(11), 0, dp(11), 0)
        val fill = if (filled) palette.accent else palette.quiet
        val color = if (filled) palette.onAccent else palette.ink
        val disabled = intArrayOf(-android.R.attr.state_enabled)
        setTextColor(ColorStateList(arrayOf(disabled, intArrayOf()), intArrayOf(palette.muted, color)))
        background = RippleDrawable(ColorStateList.valueOf(0x245c6dd8), StateListDrawable().apply {
            addState(disabled,shape(palette.quiet,14))
            addState(intArrayOf(),shape(fill,14))
        },null)
        setOnClickListener { action() }
    }
    private fun field(label: String, type: Int) = EditText(this).apply {
        hint = label
        contentDescription = label
        inputType = type
        isSingleLine = true
        setTextColor(palette.ink)
        setHintTextColor(palette.muted)
        setPadding(dp(9), 0, dp(9), 0)
        textSize = 13f
        background = shape(palette.quiet, 9)
    }
    private fun shape(fill: Int, radius: Int) = GradientDrawable().apply { setColor(fill); cornerRadius = dp(radius).toFloat() }

    private fun formatBytes(size: Long): String {
        val (value, suffix) = when {
            size >= 1_000_000_000 -> size / 1_000_000_000.0 to "GB"
            size >= 1_000_000 -> size / 1_000_000.0 to "MB"
            else -> size / 1000.0 to "KB"
        }
        return String.format(Locale.ROOT, "%.1f %s", value, suffix)
    }

    private data class Palette(val paper: Int, val surface: Int, val ink: Int, val muted: Int,
        val border: Int, val accent: Int, val onAccent: Int, val quiet: Int) {
        constructor(paper: Long, surface: Long, ink: Long, muted: Long, border: Long, accent: Long, onAccent: Long, quiet: Long) :
            this(paper.toInt(), surface.toInt(), ink.toInt(), muted.toInt(), border.toInt(), accent.toInt(), onAccent.toInt(), quiet.toInt())
    }

    companion object {
        private const val CAMERA_PERMISSION = 10
        private const val MEDIA_PERMISSION = 11
        private const val QR_RESULT = 12
        private const val ORIGINAL_PERMISSION = 13
    }
}

