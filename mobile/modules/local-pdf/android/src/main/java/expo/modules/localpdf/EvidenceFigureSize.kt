package expo.modules.localpdf

import kotlin.math.ceil

internal data class EvidenceFigureSize(
  val imageHeight: Float,
  val textHeight: Int,
  val minimumTextHeight: Int,
  val captionSpace: Int = 0
) {
  fun scaledImageHeight(percent: Int) = (imageHeight * percent / 100f).coerceAtLeast(1f)

  fun imageBlockHeightAt(percent: Int) = ceil(scaledImageHeight(percent)).toInt() + captionSpace

  fun heightAt(percent: Int) = maxOf(imageBlockHeightAt(percent), textHeight)

  fun minimumHeightAt(percent: Int) = maxOf(imageBlockHeightAt(percent), minimumTextHeight)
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
  if (!allowContinuation) return null

  // Keep each image and caption together; continue only the excess text.
  for (percent in 100 downTo 90) {
    val firstMinimum = first.minimumHeightAt(percent)
    val secondMinimum = second.minimumHeightAt(percent)
    if (firstMinimum + secondMinimum > rows) continue
    val firstHeight = maxOf(firstMinimum, rows - second.heightAt(percent), rows / 2)
      .coerceAtMost(minOf(first.heightAt(percent), rows - secondMinimum))
    return EvidencePair(percent, firstHeight, rows - firstHeight)
  }
  return null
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
    if (!startingEvidence && !freshPage) return null
  }
  for (percent in 100 downTo 90) {
    val height = first.heightAt(percent)
    if (height <= available) return EvidencePage(percent, height)
  }
  if (freshPage) {
    val percent = (100 downTo 90).firstOrNull { first.minimumHeightAt(it) <= available }
    if (percent != null) return EvidencePage(percent, available)
  }
  return null
}
