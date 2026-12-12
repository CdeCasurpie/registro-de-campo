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
private const val MARGIN = 54
private const val CONTENT_TOP = 105
private const val CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN
private const val CONTENT_BOTTOM = 770
private const val MAX_PHOTO_EDGE = 1400
private const val SECTION_HEIGHT = 25
private const val SECTION_GAP = 16
private const val SECTION_AFTER = 10
private const val CARD_PADDING = 12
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
  val regular = Typeface.createFromAsset(assets, "$ASSET_DIRECTORY/LiberationSerif-Regular.ttf")
  val bold = Typeface.createFromAsset(assets, "$ASSET_DIRECTORY/LiberationSerif-Bold.ttf")
  val logo = assets.open("$ASSET_DIRECTORY/claro-logo.png").use { checkNotNull(BitmapFactory.decodeStream(it)) }
  val document = PdfDocument()
  val layout = ReportLayout(document, regular, bold, logo, checkActive)
  val bitmaps = mutableListOf(logo)
  try {
    layout.title(report.getString("title"))
    val details = report.getJSONArray("details")
    layout.details(List(details.length()) { index ->
      val row = details.getJSONObject(index)
      row.getString("label") to row.getString("value")
    })
    layout.description(report.getString("description"))

    val penalties = report.getJSONArray("penalties")
    if (penalties.length() > 0) {
      layout.penalties(List(penalties.length()) { index ->
        val item = penalties.getJSONObject(index)
        item.getString("code") to item.getString("description")
      })
    }

    val photos = report.getJSONArray("photos")
    require(photos.length() in 1..12)
    val root = evidence.canonicalFile
    for (index in 0 until photos.length()) {
      checkActive()
      val photo = photos.getJSONObject(index)
      val uri = Uri.parse(photo.getString("uri"))
      val path = uri.path ?: throw UnreadableReportPhoto(index)
      val file = File(path).canonicalFile
      if (uri.scheme != "file" || file.parentFile != root || !file.isFile) throw UnreadableReportPhoto(index)
      val bitmap = decodeReportPhoto(file) ?: throw UnreadableReportPhoto(index)
      // Keep bounded, sampled bitmaps alive until the PDF writer has consumed all pages.
      bitmaps.add(bitmap)
      layout.photo(index + 1, photo.getString("title"), photo.getString("description"), bitmap)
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
  private val ink = Color.rgb(0x16, 0x2D, 0x40)
  private val muted = Color.rgb(0x42, 0x5C, 0x71)
  private val blue = Color.rgb(0x5D, 0x7B, 0x93)
  private val paper = Color.rgb(0xF3, 0xF6, 0xF9)
  private val band = Color.rgb(0xE7, 0xEE, 0xF4)
  private val divider = Color.rgb(0xD3, 0xDE, 0xE7)
  private val decoration = Paint(Paint.ANTI_ALIAS_FLAG)
  private val imagePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

  private fun fill(left: Float, top: Float, right: Float, bottom: Float, color: Int, radius: Float = 0f) {
    decoration.color = color
    canvas.drawRoundRect(left, top, right, bottom, radius, radius, decoration)
  }

  fun finishPage() {
    val page = activePage ?: return
    fill(MARGIN.toFloat(), 787f, (PAGE_WIDTH - MARGIN).toFloat(), 787.8f, divider)
    val folio = "PÁG. ${pageNumber.toString().padStart(2, '0')}"
    val footerPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = muted
      typeface = bold
      textSize = 9f
      textAlign = Paint.Align.RIGHT
    }
    canvas.drawText(folio, (PAGE_WIDTH - MARGIN).toFloat(), 807f, footerPaint)
    drawAt(lines("INSPECCIÓN TÉCNICA", size = 9f, face = bold, color = muted), MARGIN, 799)
    document.finishPage(page)
    activePage = null
  }

  private fun nextPage() {
    checkActive()
    finishPage()
    pageNumber += 1
    activePage = document.startPage(PdfDocument.PageInfo.Builder(PAGE_WIDTH, PAGE_HEIGHT, pageNumber).create())
    val logoRight = PAGE_WIDTH - MARGIN.toFloat()
    canvas.drawBitmap(logo, null, RectF(logoRight - 50, 30f, logoRight, 80f), imagePaint)
    drawAt(lines(DOCUMENT_LABEL, size = 10f, face = bold, color = muted), MARGIN, 51)
    fill(MARGIN.toFloat(), 88f, logoRight, 89f, divider)
    fill(MARGIN.toFloat(), 87f, (MARGIN + 44).toFloat(), 90f, blue)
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
    spacing: Float = 2.2f
  ): StaticLayout {
    val paint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      this.color = color
      textSize = size
      typeface = face
    }
    return StaticLayout.Builder.obtain(value, 0, value.length, paint, width)
      .setAlignment(Layout.Alignment.ALIGN_NORMAL)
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

  fun title(value: String) {
    val block = lines(value, size = 29f, face = bold, spacing = 1f)
    nextPage()
    drawAt(block, MARGIN, y)
    y += block.height + 4
  }

  private fun section(value: String, followingHeight: Int) {
    needSpace((if (y == CONTENT_TOP) 0 else SECTION_GAP) + SECTION_HEIGHT + SECTION_AFTER + followingHeight)
    if (y != CONTENT_TOP) y += SECTION_GAP
    val left = MARGIN.toFloat()
    fill(left, y.toFloat(), (PAGE_WIDTH - MARGIN).toFloat(), (y + SECTION_HEIGHT).toFloat(), band, 4f)
    fill(left, (y + 5).toFloat(), left + 3f, (y + SECTION_HEIGHT - 5).toFloat(), blue, 1.5f)
    val block = lines(value, CONTENT_WIDTH - 24, size = 10.5f, face = bold)
    drawAt(block, MARGIN + 13, y + (SECTION_HEIGHT - block.height) / 2)
    y += SECTION_HEIGHT + SECTION_AFTER
  }

  fun details(items: List<Pair<String, String>>) {
    val gutter = 8
    val column = (CONTENT_WIDTH - gutter) / 2
    val width = column - 2 * CARD_PADDING
    val rows = items.map { (label, value) ->
      lines(label, width, size = 9f, face = bold, color = muted) to lines(value, width, size = 12.5f)
    }.chunked(2)
    val heights = rows.map { row -> row.maxOf { (label, value) -> label.height + value.height + 25 } }
    section("DATOS GENERALES", heights.sum() + gutter * (rows.size - 1))
    rows.forEachIndexed { index, row ->
      if (index > 0) y += gutter
      val height = heights[index]
      row.forEachIndexed { col, (label, value) ->
        val left = MARGIN + col * (column + gutter)
        fill(left.toFloat(), y.toFloat(), (left + column).toFloat(), (y + height).toFloat(), paper, 4f)
        drawAt(label, left + CARD_PADDING, y + 9)
        drawAt(value, left + CARD_PADDING, y + 13 + label.height)
      }
      y += height
    }
  }

  fun description(value: String) {
    val block = lines(value, size = 11.5f, spacing = 3f)
    section("DESCRIPCIÓN GENERAL", block.getLineTop(min(2, block.lineCount)))
    text(block)
  }

  fun penalties(values: List<Pair<String, String>>) {
    values.forEachIndexed { index, (code, description) ->
      val label = lines(code, size = 10f, face = bold, color = muted)
      val body = lines(description)
      val minHeight = label.height + 4 + body.getLineTop(min(2, body.lineCount))
      if (index == 0) section("PENALIDADES", minHeight)
      else if (y + minHeight > CONTENT_BOTTOM) {
        nextPage()
        section("PENALIDADES · CONTINUACIÓN", minHeight)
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

  private fun text(block: StaticLayout, from: Int = 0, continued: (() -> Unit)? = null, left: Int = MARGIN) {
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
      drawAt(block, left, y, start, end)
      y += block.getLineTop(end) - offset
      start = end
    }
  }

  fun photo(number: Int, title: String, description: String, bitmap: Bitmap) {
    val innerWidth = CONTENT_WIDTH - 2 * CARD_PADDING
    val figure = "FIGURA ${number.toString().padStart(2, '0')}"
    val label = lines(figure, innerWidth, size = 9f, face = bold, color = muted)
    val caption = lines(title, innerWidth, size = 13f, face = bold)
    val block = lines(description, innerWidth)
    val scale = min(min(innerWidth.toFloat(), 420f) / bitmap.width, 282f / bitmap.height)
    val width = bitmap.width * scale
    val height = (bitmap.height * scale).toInt().coerceAtLeast(1)
    val captionArea = CARD_PADDING * 2 + height + 6 + label.height + 4 + caption.height + 5
    val frame = captionArea + CARD_PADDING
    val maxTextHeight = CONTENT_BOTTOM - CONTENT_TOP - SECTION_HEIGHT - SECTION_AFTER - frame
    val reserve = if (block.height <= maxTextHeight) block.height else block.getLineTop(min(2, block.lineCount))
    val figureHeight = frame + reserve
    if (number == 1) {
      section("EVIDENCIA FOTOGRÁFICA", figureHeight)
    } else if (y + figureHeight > CONTENT_BOTTOM) {
      nextPage()
      section("EVIDENCIA FOTOGRÁFICA · CONTINUACIÓN", figureHeight)
    }
    val end = lastLineThatFits(block, 0, CONTENT_BOTTOM - y - frame)
    val cardBottom = y + frame + block.getLineTop(end)
    fill(MARGIN.toFloat(), y.toFloat(), (PAGE_WIDTH - MARGIN).toFloat(), cardBottom.toFloat(), paper, 5f)
    val imageTop = (y + CARD_PADDING).toFloat()
    val imageLeft = (PAGE_WIDTH - width) / 2
    canvas.drawBitmap(bitmap, null, RectF(imageLeft, imageTop, imageLeft + width, imageTop + height), imagePaint)
    val textLeft = MARGIN + CARD_PADDING
    val labelTop = y + CARD_PADDING + height + CARD_PADDING + 6
    drawAt(label, textLeft, labelTop)
    drawAt(caption, textLeft, labelTop + label.height + 4)
    if (end > 0) drawAt(block, textLeft, y + captionArea, end = end)
    y = cardBottom
    if (end < block.lineCount) {
      val continuation = { section("$figure · CONTINUACIÓN", block.getLineTop(1)) }
      nextPage()
      continuation()
      // Retain the card's inner alignment on subsequent pages.
      text(block, end, continuation, textLeft)
    }
    y += 16
  }
}
