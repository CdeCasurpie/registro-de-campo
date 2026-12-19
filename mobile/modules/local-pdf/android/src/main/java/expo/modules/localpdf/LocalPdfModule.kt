package expo.modules.localpdf

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.File
import java.io.InterruptedIOException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.roundToInt

class LocalPdfModule : Module() {
  private val reportQueue = Mutex()
  private val jobs = ConcurrentHashMap<String, AtomicBoolean>()

  override fun definition() = ModuleDefinition {
    Name("LocalPdf")

    Function("cancelReport") { jobId: String ->
      jobs[jobId]?.set(true)
    }

    AsyncFunction("composeEmail") Coroutine { uri: String, recipients: List<String>, subject: String, body: String ->
      withContext(Dispatchers.Main) {
        val activity = appContext.currentActivity ?: return@withContext EmailComposeResult.UNAVAILABLE.name
        composeReportEmail(activity, uri, recipients, subject, body).name
      }
    }

    AsyncFunction("generateReport") Coroutine { jobId: String, payload: String ->
      require(payload.length <= 1_000_000)
      val cancelled = AtomicBoolean(false)
      check(jobs.putIfAbsent(jobId, cancelled) == null)
      fun checkActive() {
        if (cancelled.get()) throw InterruptedIOException("Generación cancelada.")
      }
      try {
        withContext(Dispatchers.IO) {
          reportQueue.withLock {
            checkActive()
            val context = requireNotNull(appContext.reactContext)
            val evidence = File(appContext.persistentFilesDirectory, "evidence")
            withTemporaryFile("autoinspect-report-", ".pdf", context.cacheDir) { output ->
              writeReportPdf(JSONObject(payload), evidence, output, context.assets, ::checkActive)
              Uri.fromFile(output).toString()
            }
          }
        }
      } finally {
        jobs.remove(jobId, cancelled)
      }
    }

    AsyncFunction("pageCount") Coroutine { uri: String ->
      withContext(Dispatchers.IO) { withPdf(uri) { it.pageCount } }
    }

    AsyncFunction("renderPage") Coroutine { uri: String, index: Int, requestedWidth: Int ->
      withContext(Dispatchers.IO) {
        val cache = requireNotNull(appContext.reactContext).cacheDir
        withPdf(uri) { document ->
          document.openPage(index).use { page ->
            val width = requestedWidth.coerceIn(300, 1100)
            val height = (width.toDouble() * page.height / page.width).roundToInt().coerceIn(1, 1800)
            val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            try {
              bitmap.eraseColor(Color.WHITE)
              page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
              withTemporaryFile("autoinspect-page-", ".jpg", cache) { output ->
                output.outputStream().use { check(bitmap.compress(Bitmap.CompressFormat.JPEG, 88, it)) }
                mapOf("uri" to Uri.fromFile(output).toString(), "ratio" to width.toDouble() / height)
              }
            } finally {
              bitmap.recycle()
            }
          }
        }
      }
    }
  }

  private fun <T> withTemporaryFile(prefix: String, suffix: String, directory: File, action: (File) -> T): T {
    val output = File.createTempFile(prefix, suffix, directory)
    var finished = false
    try {
      val result = action(output)
      finished = true
      return result
    } finally {
      if (!finished) output.delete()
    }
  }

  private fun <T> withPdf(uriString: String, action: (PdfRenderer) -> T): T {
    val context = requireNotNull(appContext.reactContext)
    val uri = Uri.parse(uriString)
    require(uri.scheme == "file")
    val file = File(requireNotNull(uri.path)).canonicalFile
    val root = context.applicationInfo.dataDir
    require(file.path.startsWith(File(root).canonicalPath + File.separator))
    require(file.extension.equals("pdf", ignoreCase = true))
    val fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    val renderer = try {
      PdfRenderer(fd)
    } catch (error: Exception) {
      fd.close()
      throw error
    }
    return renderer.use(action)
  }
}
