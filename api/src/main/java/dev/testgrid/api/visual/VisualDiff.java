package dev.testgrid.api.visual;

import java.awt.image.BufferedImage;

/**
 * PRD-14 FR-1, ADR-008: the per-pixel comparison. A pure function of two decoded images and a
 * threshold, so the same inputs always give the same count.
 *
 * <p>The colour distance is the perceptual YIQ delta of Kotsarenko and Ramos (2010), with the
 * coefficients pixelmatch uses and Playwright 1.65.1 bundles for {@code toHaveScreenshot}, so a
 * {@code pixelThreshold} here means what Playwright's {@code threshold} means: 0 is exact, 1
 * accepts anything. Unlike pixelmatch, anti-aliased pixels are not excused; capture runs in one
 * pinned image per engine, so its anti-aliasing doesn't move between runs, and excusing it would
 * also hide a one-pixel border change.
 *
 * <p>O(width × height) time; the diff image is O(width × height) memory, and only when drawn.
 */
public final class VisualDiff {

  /** The largest possible delta (white against black), as in pixelmatch. */
  static final double MAX_DELTA = 35215.0;

  private static final int CHANGED = 0xFFFF0000;

  public record Result(boolean sizeMismatch, Integer diffPixels, BufferedImage diffImage) {}

  private VisualDiff() {}

  /**
   * Counts pixels whose delta exceeds the threshold. Images of different sizes are not compared:
   * the result says so and has no count. {@code drawDiff} also returns the baseline faded to grey
   * with every counted pixel in red.
   */
  public static Result compare(
      BufferedImage baseline, BufferedImage current, double pixelThreshold, boolean drawDiff) {
    if (pixelThreshold <= 0 || pixelThreshold > 1) {
      throw new IllegalArgumentException("pixelThreshold must be in (0, 1]");
    }
    int width = baseline.getWidth();
    int height = baseline.getHeight();
    if (width != current.getWidth() || height != current.getHeight()) {
      return new Result(true, null, null);
    }
    double maxDelta = MAX_DELTA * pixelThreshold * pixelThreshold;
    int[] a = baseline.getRGB(0, 0, width, height, null, 0, width);
    int[] b = current.getRGB(0, 0, width, height, null, 0, width);
    int[] out = drawDiff ? new int[a.length] : null;
    int diff = 0;
    for (int i = 0; i < a.length; i++) {
      boolean changed = a[i] != b[i] && delta(a[i], b[i]) > maxDelta;
      if (changed) {
        diff++;
      }
      if (out != null) {
        out[i] = changed ? CHANGED : faded(a[i]);
      }
    }
    BufferedImage image = null;
    if (out != null) {
      image = new BufferedImage(width, height, BufferedImage.TYPE_INT_ARGB);
      image.setRGB(0, 0, width, height, out, 0, width);
    }
    return new Result(false, diff, image);
  }

  /** True when the count is within the allowed share of pixels (equal passes). */
  public static boolean withinRatio(int diffPixels, long totalPixels, double maxDiffRatio) {
    return diffPixels <= maxDiffRatio * totalPixels;
  }

  /** Squared YIQ distance of two ARGB pixels, each blended onto white first. */
  static double delta(int p1, int p2) {
    double[] c1 = blended(p1);
    double[] c2 = blended(p2);
    double y = y(c1) - y(c2);
    double i = i(c1) - i(c2);
    double q = q(c1) - q(c2);
    return 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
  }

  private static double[] blended(int argb) {
    double alpha = ((argb >>> 24) & 0xFF) / 255.0;
    double[] rgb = {(argb >> 16) & 0xFF, (argb >> 8) & 0xFF, argb & 0xFF};
    if (alpha < 1) {
      for (int k = 0; k < 3; k++) {
        rgb[k] = 255 + (rgb[k] - 255) * alpha;
      }
    }
    return rgb;
  }

  private static double y(double[] c) {
    return c[0] * 0.29889531 + c[1] * 0.58662247 + c[2] * 0.11448223;
  }

  private static double i(double[] c) {
    return c[0] * 0.59597799 - c[1] * 0.27417610 - c[2] * 0.32180189;
  }

  private static double q(double[] c) {
    return c[0] * 0.21147017 - c[1] * 0.52261711 + c[2] * 0.31114694;
  }

  /** The baseline pixel as light grey, so the red marks stand out on the page's outline. */
  private static int faded(int argb) {
    int grey = (int) Math.round(255 + (y(blended(argb)) - 255) * 0.1);
    return 0xFF000000 | (grey << 16) | (grey << 8) | grey;
  }
}
