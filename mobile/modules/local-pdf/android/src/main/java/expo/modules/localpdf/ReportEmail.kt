package expo.modules.localpdf

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

class ReportFileProvider : FileProvider()

private val knownMailPackages = listOf(
  "com.google.android.gm",
  "com.microsoft.office.outlook",
  "com.samsung.android.email.provider"
)

internal enum class EmailComposeResult { OPENED, CANCELLED, UNAVAILABLE }

internal suspend fun composeReportEmail(
  activity: Activity,
  attachment: String,
  recipients: List<String>,
  subject: String,
  body: String
): EmailComposeResult {
  require(recipients.size <= 30 && recipients.all { it.length <= 254 && it.none(Char::isWhitespace) })
  val source = Uri.parse(attachment)
  require(source.scheme == "file")
  val file = File(requireNotNull(source.path)).canonicalFile
  val exports = File(activity.cacheDir, "report-exports").canonicalFile
  require(file.parentFile?.parentFile == exports && file.isFile && file.extension.equals("pdf", true))
  val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.reportexports", file)
  val send = Intent(Intent.ACTION_SEND).apply {
    type = "application/pdf"
    putExtra(Intent.EXTRA_EMAIL, recipients.toTypedArray())
    putExtra(Intent.EXTRA_SUBJECT, subject)
    putExtra(Intent.EXTRA_TEXT, body)
    putExtra(Intent.EXTRA_STREAM, uri)
    clipData = ClipData.newRawUri(file.name, uri)
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }

  fun open(intent: Intent): Boolean = try {
    activity.startActivity(intent)
    true
  } catch (_: ActivityNotFoundException) {
    false
  } catch (_: SecurityException) {
    false
  }

  // Discover email apps with mailto and check that each can also receive a PDF attachment.
  // Include known clients that can share PDFs but may not advertise a mailto handler.
  val manager = activity.packageManager
  val mailto = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:"))
  val packages = manager.queryIntentActivities(mailto, PackageManager.MATCH_DEFAULT_ONLY)
    .map { it.activityInfo.packageName }
    .plus(knownMailPackages)
    .distinct()
  val targets = packages.mapNotNull { packageName ->
    val intent = Intent(send).setPackage(packageName)
    val match = manager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY) ?: return@mapNotNull null
    val label = match.activityInfo.applicationInfo.loadLabel(manager).toString()
    label to intent
  }.sortedWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.first })
  if (targets.isEmpty() || activity.isFinishing || activity.isDestroyed) return EmailComposeResult.UNAVAILABLE

  return suspendCancellableCoroutine { continuation ->
    fun finish(result: EmailComposeResult) {
      if (continuation.isActive) continuation.resume(result)
    }
    val dialog = AlertDialog.Builder(activity)
      .setTitle("Elegir aplicación de correo")
      .setItems(targets.map { it.first }.toTypedArray()) { _, index ->
        finish(if (open(targets[index].second)) EmailComposeResult.OPENED else EmailComposeResult.UNAVAILABLE)
      }
      .setNegativeButton("Cancelar", null)
      .create()
    dialog.setOnDismissListener { finish(EmailComposeResult.CANCELLED) }
    dialog.show()
    continuation.invokeOnCancellation { activity.runOnUiThread { dialog.dismiss() } }
  }
}
