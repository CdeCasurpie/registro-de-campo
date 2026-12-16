package expo.modules.localpdf

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class EvidenceFigureSizeTest {
  private val figure = EvidenceFigureSize(250f, 30, 30)

  @Test fun fitsWithoutScalingAtThePageBoundary() {
    assertEquals(EvidencePair(100, 250, 250), planEvidencePair(figure, figure, available = 520, gap = 20))
  }

  @Test fun choosesTheLargestScaleThatFits() {
    assertEquals(EvidencePair(97, 243, 243), planEvidencePair(figure, figure, available = 506, gap = 20))
  }

  @Test fun neverShrinksByMoreThanTenPercent() {
    assertEquals(EvidencePair(90, 225, 225), planEvidencePair(figure, figure, available = 470, gap = 20))
    assertNull(planEvidencePair(figure, figure, available = 469, gap = 20))
  }

  @Test fun accountsForLongDescriptionsWithoutScalingText() {
    val longCaption = EvidenceFigureSize(250f, 520, 45)
    assertNull(planEvidencePair(figure, longCaption, available = 640, gap = 20))
    assertEquals(EvidencePair(100, 250, 370),
      planEvidencePair(figure, longCaption, available = 640, gap = 20, allowContinuation = true))
  }

  @Test fun keepsTwoLargePhotosTogetherWithTwoLongObservations() {
    val longCaption = EvidenceFigureSize(255f, 800, 60)
    assertEquals(EvidencePair(100, 310, 310),
      planEvidencePair(longCaption, longCaption, available = 640, gap = 20, allowContinuation = true))
  }

  @Test fun rowUsesTheTallerOfImageAndText() {
    assertEquals(250, figure.heightAt(100))
    assertEquals(260, EvidenceFigureSize(100f, 260, 30).heightAt(100))
  }

  @Test fun startsEvidenceInTheSpaceLeftByTheDescriptionEvenWhenOnlyOnePhotoFits() {
    val portrait = EvidenceFigureSize(255f, 42, 42)
    assertEquals(EvidencePage(100, 255),
      planEvidencePage(portrait, portrait, available = 348, gap = 20, freshPage = false, startingEvidence = true))
  }

  @Test fun startsWithTwoWhenTheyFitOrMovesBothIfNeitherFits() {
    assertEquals(EvidencePage(100, 250, 250),
      planEvidencePage(figure, figure, available = 520, gap = 20, freshPage = false, startingEvidence = true))
    assertEquals(EvidencePage(90, 225),
      planEvidencePage(figure, figure, available = 225, gap = 20, freshPage = false, startingEvidence = true))
    assertNull(planEvidencePage(figure, figure, available = 224, gap = 20, freshPage = false, startingEvidence = true))
  }

  @Test fun remainingPhotosStayInPairsWhenContinuingAfterTheFirstPage() {
    assertNull(planEvidencePage(figure, figure, available = 350, gap = 20, freshPage = false, startingEvidence = false))
    assertEquals(EvidencePage(100, 250, 250),
      planEvidencePage(figure, figure, available = 640, gap = 20, freshPage = true, startingEvidence = false))
  }

  @Test fun reservesSpaceForTheCaptionEvenAtMinimumScale() {
    val withCaption = EvidenceFigureSize(255f, 50, 35, captionSpace = 30)
    assertEquals(260, withCaption.imageBlockHeightAt(90))
    assertNull(planEvidencePage(withCaption, null, 259, gap = 20, freshPage = false, startingEvidence = true))
    assertEquals(EvidencePage(90, 260),
      planEvidencePage(withCaption, null, 260, gap = 20, freshPage = false, startingEvidence = true))
    assertEquals(EvidencePage(100, 285),
      planEvidencePage(withCaption, withCaption, 539, gap = 20, freshPage = false, startingEvidence = true))
    assertEquals(EvidencePage(90, 260, 260),
      planEvidencePage(withCaption, withCaption, 540, gap = 20, freshPage = false, startingEvidence = true))
  }

  @Test fun longObservationsCanContinueWithoutMovingEitherCaption() {
    val long = EvidenceFigureSize(255f, 900, 80, captionSpace = 60)
    assertEquals(EvidencePage(95, 303, 303),
      planEvidencePage(long, long, 626, gap = 20, freshPage = true, startingEvidence = false))
    assertEquals(EvidencePage(90, 290, 290),
      planEvidencePage(long, long, 600, gap = 20, freshPage = true, startingEvidence = false))
    assertEquals(EvidencePage(100, 599),
      planEvidencePage(long, long, 599, gap = 20, freshPage = true, startingEvidence = false))
  }
}
