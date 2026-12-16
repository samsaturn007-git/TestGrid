package dev.testgrid.api.visual;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-14 FR-3: the rendering-noise thresholds, copied onto every comparison when it is made.
 *
 * <p>{@code pixelThreshold} is the per-pixel YIQ distance (0 exact … 1 anything; Playwright's
 * {@code threshold}, default 0.2). {@code maxDiffRatio} is the share of the image's pixels that may
 * differ before the comparison is a {@code DIFF} (equal passes). {@code maxSnapshotsPerAttempt}
 * bounds storage per attempt.
 */
@ConfigurationProperties("testgrid.visual")
public record VisualProperties(
    @DefaultValue("0.2") double pixelThreshold,
    @DefaultValue("0.001") double maxDiffRatio,
    @DefaultValue("20") int maxSnapshotsPerAttempt) {

  public VisualProperties {
    if (!(pixelThreshold > 0 && pixelThreshold <= 1)) {
      throw new IllegalArgumentException("testgrid.visual.pixel-threshold must be in (0, 1]");
    }
    if (!(maxDiffRatio >= 0 && maxDiffRatio <= 1)) {
      throw new IllegalArgumentException("testgrid.visual.max-diff-ratio must be in [0, 1]");
    }
    if (maxSnapshotsPerAttempt < 1 || maxSnapshotsPerAttempt > 100) {
      throw new IllegalArgumentException(
          "testgrid.visual.max-snapshots-per-attempt must be 1..100");
    }
  }
}
