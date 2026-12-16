package dev.testgrid.api.visual;

import dev.testgrid.api.common.ApiNullable;
import java.util.UUID;

/** The worker's answer to a snapshot upload: what the comparison found. */
public record VisualCaptureView(
    UUID id,
    VisualOutcome outcome,
    VisualReview review,
    @ApiNullable Integer diffPixels,
    long totalPixels) {

  static VisualCaptureView of(VisualRepository.Comparison c) {
    return new VisualCaptureView(
        c.id(), c.outcome(), c.review(), c.diffPixels(), (long) c.width() * c.height());
  }
}
