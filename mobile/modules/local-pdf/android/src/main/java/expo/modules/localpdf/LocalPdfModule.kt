package expo.modules.localpdf

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.pdf.PdfRenderer
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.util.Base64
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import kotlin.math.roundToInt

class LocalPdfModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LocalPdf")

    AsyncFunction("pageCount") { uri: String ->
      withPdf(uri) { it.pageCount }
    }

    AsyncFunction("renderPage") { uri: String, index: Int, requestedWidth: Int ->
      withPdf(uri) { document ->
        document.openPage(index).use { page ->
          val width = requestedWidth.coerceIn(300, 1100)
          val height = (width.toDouble() * page.height / page.width).roundToInt().coerceIn(1, 1800)
          val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
          try {
            bitmap.eraseColor(Color.WHITE)
            page.render(bitmap, null, null, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
            val output = ByteArrayOutputStream()
            check(bitmap.compress(Bitmap.CompressFormat.JPEG, 88, output))
            mapOf(
              "base64" to Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP),
              "ratio" to width.toDouble() / height
            )
          } finally {
            bitmap.recycle()
          }
        }
      }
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
