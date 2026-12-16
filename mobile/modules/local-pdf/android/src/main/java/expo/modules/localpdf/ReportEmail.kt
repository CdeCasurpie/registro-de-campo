package expo.modules.localpdf

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

class ReportFileProvider : FileProvider()

private const val GMAIL = "com.google.android.gm"

internal fun composeReportEmail(
  activity: Activity,
  attachment: String,
  recipients: List<String>,
  subject: String,
  body: String
): Boolean {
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

  // ACTION_SENDTO identifies mail apps; ACTION_SEND is needed to carry the attachment.
  val manager = activity.packageManager
  if (open(Intent(send).setPackage(GMAIL))) return true
  val mailto = Intent(Intent.ACTION_SENDTO, Uri.parse("mailto:"))
  val packages = manager.queryIntentActivities(mailto, PackageManager.MATCH_DEFAULT_ONLY)
    .map { it.activityInfo.packageName }
    .distinct()
    .filter { it != GMAIL }
  val targets = packages.map { Intent(send).setPackage(it) }
    .filter { it.resolveActivity(manager) != null }
  return when (targets.size) {
    0 -> false
    1 -> open(targets.first())
    else -> open(Intent.createChooser(targets.first(), "Abrir con correo").apply {
      putExtra(Intent.EXTRA_INITIAL_INTENTS, targets.drop(1).toTypedArray())
    })
  }
}
