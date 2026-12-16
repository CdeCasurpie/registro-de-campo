package expo.modules.localpdf

import android.content.res.AssetManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.text.Layout
import android.text.StaticLayout
import android.text.TextPaint
import expo.modules.kotlin.exception.CodedException
import org.json.JSONObject
import java.io.File
import kotlin.math.min

private const val PAGE_WIDTH = 595
private const val PAGE_HEIGHT = 842
private const val MARGIN = 71
private const val CONTENT_TOP = 109
private const val CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN
private const val CONTENT_BOTTOM = 770
private const val MAX_PHOTO_EDGE = 1400
private const val SECTION_GAP = 13
private const val SECTION_AFTER = 6
private const val SECTION_INSET = 16
private const val SECTION_PADDING = 4
private const val EVIDENCE_HEADING = "EVIDENCIA FOTOGRÁFICA"
private const val FIGURE_GAP = 20
private const val EVIDENCE_TEXT_WIDTH = 198
private const val EVIDENCE_GUTTER = 16
private const val EVIDENCE_IMAGE_WIDTH = CONTENT_WIDTH - EVIDENCE_TEXT_WIDTH - EVIDENCE_GUTTER
private const val EVIDENCE_IMAGE_HEIGHT = 255f
private const val DESCRIPTION_GAP = 6
private const val CAPTION_GAP = 4
private const val DOCUMENT_LABEL = "INFORME DE INSPECCIÓN TÉCNICA"
private const val ASSET_DIRECTORY = "autoinspect-report"

internal class UnreadableReportPhoto(index: Int) : CodedException(
  "ERR_REPORT_PHOTO", "No se pudo leer la foto ${index + 1}. Vuelve a añadirla en Fotos.", null
)

internal fun writeReportPdf(
  report: JSONObject,
  evidence: File,
  output: File,
  assets: AssetManager,
  checkActive: () -> Unit
) {
  val regular = Typeface.createFromAsset(assets, "$ASSET_DIRECTORY/LiberationSans-Regular.ttf")
  val bold = Typeface.createFromAsset(assets, "$ASSET_DIRECTORY/LiberationSans-Bold.ttf")
  val logo = assets.open("$ASSET_DIRECTORY/claro-logo.png").use { checkNotNull(BitmapFactory.decodeStream(it)) }
  val document = PdfDocument()
  val layout = ReportLayout(document, regular, bold, logo, checkActive)
  val bitmaps = mutableListOf(logo)
  try {
    layout.title()
    val details = report.getJSONArray("details")
    layout.details(List(details.length()) { index ->
      val row = details.getJSONObject(index)
      row.getString("label") to row.getString("value")
    })
    layout.description(report.getString("description"))

    val photos = report.getJSONArray("photos")
    require(photos.length() in 1..12)
    val root = evidence.canonicalFile
    val evidencePhotos = List(photos.length()) { index ->
      checkActive()
      val photo = photos.getJSONObject(index)
      val uri = Uri.parse(photo.getString("uri"))
      val path = uri.path ?: throw UnreadableReportPhoto(index)
      val file = File(path).canonicalFile
      if (uri.scheme != "file" || file.parentFile != root || !file.isFile) throw UnreadableReportPhoto(index)
      val bitmap = decodeReportPhoto(file) ?: throw UnreadableReportPhoto(index)
      // Keep bounded, sampled bitmaps alive until the PDF writer has consumed all pages.
      bitmaps.add(bitmap)
      EvidencePhoto(index + 1, photo.getString("title"), photo.getString("description"), bitmap)
    }
    layout.photos(evidencePhotos)
    val observations = report.optString("generalObservations", "").trim()
    if (observations.isNotEmpty()) layout.observations(observations)

    val penalties = report.getJSONArray("penalties")
    if (penalties.length() > 0) {
      layout.penalties(List(penalties.length()) { index ->
        val item = penalties.getJSONObject(index)
        item.getString("code") to item.getString("description")
      })
    }

    layout.finishPage()
    checkActive()
    output.outputStream().use { document.writeTo(it) }
    checkActive()
    check(output.length() > 0)
  } finally {
    try {
      layout.finishPage()
    } finally {
      try {
        document.close()
      } finally {
        bitmaps.forEach(Bitmap::recycle)
      }
    }
  }
}

private fun decodeReportPhoto(file: File): Bitmap? {
  val size = BitmapFactory.Options().apply { inJustDecodeBounds = true }
  BitmapFactory.decodeFile(file.path, size)
  if (size.outWidth <= 0 || size.outHeight <= 0) return null
  var sample = 1
  val longestEdge = maxOf(size.outWidth, size.outHeight)
  while (longestEdge / sample > MAX_PHOTO_EDGE) sample *= 2
  return BitmapFactory.decodeFile(file.path, BitmapFactory.Options().apply {
    inSampleSize = sample
    inPreferredConfig = Bitmap.Config.RGB_565
  })
}

private data class EvidencePhoto(val number: Int, val title: String, val description: String, val bitmap: Bitmap)

private class ReportLayout(
  private val document: PdfDocument,
  private val regular: Typeface,
  private val bold: Typeface,
  private val logo: Bitmap,
  private val checkActive: () -> Unit
) {
  private var activePage: PdfDocument.Page? = null
  private var pageNumber = 0
  private var y = CONTENT_TOP
  private val canvas get() = checkNotNull(activePage).canvas
  private val ink = Color.rgb(29, 29, 29)
  private val muted = Color.rgb(82, 82, 82)
  private val divider = Color.rgb(120, 120, 120)
  private val sectionPaint = Paint().apply { color = Color.rgb(93, 123, 147) }
  private val rulePaint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val imagePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

  private fun rule(at: Float, color: Int = divider, thickness: Float = 0.45f) {
    rulePaint.color = color
    rulePaint.strokeWidth = thickness
    canvas.drawLine(MARGIN.toFloat(), at, (PAGE_WIDTH - MARGIN).toFloat(), at, rulePaint)
  }

  fun finishPage() {
    val page = activePage ?: return
    drawAt(lines(pageNumber.toString(), size = 10f, color = muted, centered = true), MARGIN, 796)
    document.finishPage(page)
    activePage = null
  }

  private fun nextPage() {
    checkActive()
    finishPage()
    pageNumber += 1
    activePage = document.startPage(PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create())
    val logoRight = PAGE_WIDTH - MARGIN.toFloat()
    val logoWidth = 71f
    val logoTop = 32f
    val logoHeight = logoWidth * logo.height / logo.width
    canvas.drawBitmap(logo, null, RectF(logoRight - logoWidth, logoTop, logoRight, logoTop + logoHeight), imagePaint)
    y = CONTENT_TOP
  }

  private fun needSpace(height: Int) {
    if (activePage == null || y + height > CONTENT_BOTTOM) nextPage()
  }

  private fun lines(
    value: CharSequence,
    width: Int = CONTENT_WIDTH,
    size: Float = 11f,
    face: Typeface = regular,
    color: Int = ink,
    spacing: Float = 2.2f,
    centered: Boolean = false
  ): StaticLayout {
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      this.color = color
      textSize = size
      typeface = face
    }
    return StaticLayout.Builder.obtain(value, 0, value.length, paint, width)
      .setAlignment(if (centered) Layout.Alignment.ALIGN_CENTER else Layout.Alignment.ALIGN_NORMAL)
      .setIncludePad(false)
      .setLineSpacing(spacing, 1f)
      .setBreakStrategy(Layout.BREAK_STRATEGY_HIGH_QUALITY)
      .build()
  }

  private fun drawAt(block: StaticLayout, x: Int, top: Int, first: Int = 0, end: Int = block.lineCount) {
    val offset = block.getLineTop(first)
    val height = block.getLineTop(end) - offset
    canvas.save()
    canvas.clipRect(x.toFloat(), top.toFloat(), (x + block.width).toFloat(), (top + height).toFloat())
    canvas.translate(x.toFloat(), (top - offset).toFloat())
    block.draw(canvas)
    canvas.restore()
  }

  fun title() {
    nextPage()
    val block = lines(DOCUMENT_LABEL, size = 14.5f, face = bold, centered = true)
    y += 23
    drawAt(block, MARGIN, y)
    y += block.height + 11
  }

  private fun heading(value: String) =
    lines(value, width = CONTENT_WIDTH - 2 * SECTION_INSET, size = 11f, face = bold, color = Color.WHITE)

  private fun headingSpace(block: StaticLayout) = block.height + 2 * SECTION_PADDING + SECTION_AFTER

  private fun section(value: String, followingHeight: Int) {
    val block = heading(value)
    val height = headingSpace(block)
    needSpace((if (y == CONTENT_TOP) 0 else SECTION_GAP) + height + followingHeight)
    if (y != CONTENT_TOP) y += SECTION_GAP
    canvas.drawRect(MARGIN.toFloat(), y.toFloat(), (PAGE_WIDTH - MARGIN).toFloat(),
      (y + height - SECTION_AFTER).toFloat(), sectionPaint)
    drawAt(block, MARGIN + SECTION_INSET, y + SECTION_PADDING)
    y += height
  }

  fun details(items: List<Pair<String, String>>) {
    val column = 122
    val rows = items.map { (label, value) ->
      lines(label, column - 8, size = 10.5f, face = bold) to lines(value, CONTENT_WIDTH - column, size = 10.5f)
    }
    val heights = rows.map { (label, value) -> maxOf(label.height, value.height) + 6 }
    section("DATOS GENERALES", heights.sum())
    rule(y.toFloat(), ink, 0.65f)
    rows.forEachIndexed { index, (label, value) ->
      drawAt(label, MARGIN, y + 3)
      drawAt(value, MARGIN + column, y + 3)
      y += heights[index]
      if (index != rows.lastIndex) rule(y.toFloat())
    }
    rule(y.toFloat(), ink, 0.65f)
  }

  fun description(value: String) {
    paragraph("DESCRIPCIÓN", value)
  }

  fun observations(value: String) {
    paragraph("OBSERVACIONES GENERALES", value)
  }

  private fun paragraph(label: String, value: String) {
    val block = lines(value, spacing = 2f)
    section(label, block.getLineTop(min(2, block.lineCount)))
    text(block, continued = { section("$label (CONTINUACIÓN)", 0) })
  }

  fun penalties(values: List<Pair<String, String>>) {
    values.forEachIndexed { index, (code, description) ->
      val label = lines(code, face = bold)
      val body = lines(description)
      val minHeight = label.height + 4 + body.getLineTop(min(2, body.lineCount))
      if (index == 0) section("PENALIDADES", minHeight)
      else if (y + minHeight > CONTENT_BOTTOM) {
        nextPage()
        section("PENALIDADES (CONTINUACIÓN)", minHeight)
      }
      drawAt(label, MARGIN, y)
      y += label.height + 4
      text(body)
      y += 9
    }
  }

  private fun lastLineThatFits(block: StaticLayout, start: Int, capacity: Int): Int {
    val offset = block.getLineTop(start)
    var end = start
    while (end < block.lineCount && block.getLineTop(end + 1) - offset <= capacity) end++
    return end
  }

  private fun text(block: StaticLayout, from: Int = 0, continued: (() -> Unit)? = null) {
    var start = from
    while (start < block.lineCount) {
      checkActive()
      val offset = block.getLineTop(start)
      if (y + block.getLineTop(start + 1) - offset > CONTENT_BOTTOM) {
        nextPage()
        continued?.invoke()
      }
      val end = lastLineThatFits(block, start, CONTENT_BOTTOM - y)
      check(end > start)
      drawAt(block, MARGIN, y, start, end)
      y += block.getLineTop(end) - offset
      start = end
    }
  }

  private data class Figure(
    val photo: EvidencePhoto,
    val noteTitle: StaticLayout,
    val caption: StaticLayout,
    val description: StaticLayout,
    val imageWidth: Float,
    val size: EvidenceFigureSize
  )

  fun photos(photos: List<EvidencePhoto>) {
    val figures = photos.map { photo ->
      val title = "Figura ${photo.number}: ${photo.title}"
      val noteTitle = lines("Sobre la $title", EVIDENCE_TEXT_WIDTH, size = 10.5f, face = bold)
      val caption = lines(title, EVIDENCE_IMAGE_WIDTH, size = 10f, centered = true)
      val description = lines(photo.description, EVIDENCE_TEXT_WIDTH, size = 10.5f)
      val bitmap = photo.bitmap
      val scale = min(EVIDENCE_IMAGE_WIDTH.toFloat() / bitmap.width, EVIDENCE_IMAGE_HEIGHT / bitmap.height)
      val lead = noteTitle.height + DESCRIPTION_GAP
      val firstLines = description.getLineTop(min(2, description.lineCount))
      Figure(photo, noteTitle, caption, description, bitmap.width * scale,
        EvidenceFigureSize(bitmap.height * scale, lead + description.height, lead + firstLines, CAPTION_GAP + caption.height))
    }
    var index = 0
    var lastImagePage = 0
    while (index < figures.size) {
      checkActive()
      val first = figures[index]
      val second = figures.getOrNull(index + 1)
      val label = if (index == 0) EVIDENCE_HEADING else "$EVIDENCE_HEADING (CONTINUACIÓN)"
      val headerHeight = headingSpace(heading(label))
      if (pageNumber == lastImagePage) nextPage()
      fun plan(): EvidencePage? {
        val freshPage = y == CONTENT_TOP
        val available = CONTENT_BOTTOM - y - headerHeight - (if (freshPage) 0 else SECTION_GAP)
        return planEvidencePage(first.size, second?.size, available, FIGURE_GAP, freshPage, startingEvidence = index == 0)
      }

      val overflow = mutableListOf<Pair<Figure, Int>>()
      val page = plan() ?: run {
        nextPage()
        checkNotNull(plan())
      }
      val secondHeight = page.secondHeight
      section(label, page.firstHeight + (secondHeight?.let { FIGURE_GAP + it } ?: 0))
      overflow.add(first to drawFigure(first, page.percent, page.firstHeight))
      index++
      if (secondHeight != null && second != null) {
        y += FIGURE_GAP
        overflow.add(second to drawFigure(second, page.percent, secondHeight))
        index++
      }
      lastImagePage = pageNumber

      // The pair stays together even when a long observation has to continue.
      val remaining = overflow.filter { (figure, end) -> end < figure.description.lineCount }
      if (remaining.isNotEmpty()) {
        nextPage()
        remaining.forEach { (figure, end) ->
          val continuation = {
            section("FIGURA ${figure.photo.number} (CONTINUACIÓN)", figure.description.getLineTop(end + 1) -
              figure.description.getLineTop(end))
          }
          continuation()
          text(figure.description, from = end, continued = continuation)
        }
      }
    }
  }

  private fun drawFigure(figure: Figure, percent: Int, rowHeight: Int): Int {
    checkActive()
    val width = figure.imageWidth * percent / 100f
    val height = figure.size.scaledImageHeight(percent)
    val imageTop = y.toFloat()
    val imageColumn = MARGIN + EVIDENCE_TEXT_WIDTH + EVIDENCE_GUTTER
    val imageLeft = imageColumn + (EVIDENCE_IMAGE_WIDTH - width) / 2
    canvas.drawBitmap(figure.photo.bitmap, null, RectF(imageLeft, imageTop, imageLeft + width, imageTop + height), imagePaint)
    drawAt(figure.caption, imageColumn, y + figure.size.imageBlockHeightAt(percent) - figure.caption.height)
    drawAt(figure.noteTitle, MARGIN, y)
    val descriptionOffset = figure.noteTitle.height + DESCRIPTION_GAP
    val end = lastLineThatFits(figure.description, 0, rowHeight - descriptionOffset)
    if (end > 0) drawAt(figure.description, MARGIN, y + descriptionOffset, end = end)
    y += rowHeight
    return end
  }
}
