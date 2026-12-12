package expo.modules.localpdf

import kotlin.math.ceil

internal data class EvidenceFigureSize(val imageHeight: Float, val textHeight: Int, val minimumTextHeight: Int) {
  fun scaledImageHeight(percent: Int) = (imageHeight * percent / 100f).coerceAtLeast(1f)

  fun heightAt(percent: Int) = maxOf(ceil(scaledImageHeight(percent)).toInt(), textHeight)

  fun minimumHeight() = maxOf(ceil(scaledImageHeight(100)).toInt(), minimumTextHeight)
}

internal data class EvidencePair(val percent: Int, val firstHeight: Int, val secondHeight: Int)

internal fun planEvidencePair(
  first: EvidenceFigureSize,
  second: EvidenceFigureSize,
  available: Int,
  gap: Int,
  allowContinuation: Boolean = false
): EvidencePair? {
  val rows = available - gap
  for (percent in 100 downTo 90) {
    val firstHeight = first.heightAt(percent)
    val secondHeight = second.heightAt(percent)
    if (firstHeight + secondHeight <= rows) return EvidencePair(percent, firstHeight, secondHeight)
  }
  if (!allowContinuation || first.minimumHeight() + second.minimumHeight() > rows) return null

  // Keep both images at their normal size and continue only the excess text.
  val firstHeight = maxOf(first.minimumHeight(), rows - second.heightAt(100), rows / 2)
    .coerceAtMost(minOf(first.heightAt(100), rows - second.minimumHeight()))
  return EvidencePair(100, firstHeight, rows - firstHeight)
}

internal data class EvidencePage(val percent: Int, val firstHeight: Int, val secondHeight: Int? = null)

internal fun planEvidencePage(
  first: EvidenceFigureSize,
  second: EvidenceFigureSize?,
  available: Int,
  gap: Int,
  freshPage: Boolean,
  startingEvidence: Boolean
): EvidencePage? {
  if (second != null) {
    val pair = planEvidencePair(first, second, available, gap, allowContinuation = freshPage)
    if (pair != null) return EvidencePage(pair.percent, pair.firstHeight, pair.secondHeight)
    if (!startingEvidence || freshPage) return null
  }
  for (percent in 100 downTo 90) {
    val height = first.heightAt(percent)
    if (height <= available) return EvidencePage(percent, height)
  }
  if (freshPage && first.minimumHeight() <= available) return EvidencePage(100, available)
  return null
}
