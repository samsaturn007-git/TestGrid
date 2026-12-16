package dev.testgrid.api.visual;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.Random;
import java.util.zip.CRC32;
import org.junit.jupiter.api.Test;

/** PRD-14 T3/T5: the comparison on stable, noisy and really changed images (VIS-001, VIS-003). */
public class VisualDiffTest {

  static final int W = 320;
  static final int H = 200;
  static final double THRESHOLD = 0.2;
  static final double MAX_RATIO = 0.001;

  /** A page with a header bar, a text block and a blue button at (40, 120) 120×40. */
  static BufferedImage page(Color button, int buttonWidth) {
    BufferedImage image = new BufferedImage(W, H, BufferedImage.TYPE_INT_ARGB);
    Graphics2D g = image.createGraphics();
    g.setColor(new Color(0xF6, 0xF4, 0xF0));
    g.fillRect(0, 0, W, H);
    g.setColor(Color.WHITE);
    g.fillRect(0, 0, W, 32);
    g.setColor(new Color(0x1D, 0x27, 0x33));
    g.fillRect(40, 60, 200, 10);
    g.fillRect(40, 80, 160, 10);
    g.setColor(button);
    g.fillRect(40, 120, buttonWidth, 40);
    g.dispose();
    return image;
  }

  static BufferedImage page() {
    return page(new Color(0x1F, 0x5F, 0xA8), 120);
  }

  @Test
  void vis003StableIdenticalCapturesHaveNoDifferingPixel() {
    for (int run = 0; run < 5; run++) {
      var result = VisualDiff.compare(page(), page(), THRESHOLD, true);
      assertThat(result.sizeMismatch()).isFalse();
      assertThat(result.diffPixels()).isZero();
      assertThat(VisualDiff.withinRatio(result.diffPixels(), W * H, MAX_RATIO)).isTrue();
    }
  }

  @Test
  void vis003RenderingNoiseBelowThePixelThresholdIsIgnored() {
    // Every pixel moved by up to ±3 per channel: what sub-pixel text rendering differences do.
    BufferedImage noisy = page();
    Random random = new Random(7);
    for (int y = 0; y < H; y++) {
      for (int x = 0; x < W; x++) {
        int rgb = noisy.getRGB(x, y);
        int r = clamp(((rgb >> 16) & 0xFF) + random.nextInt(7) - 3);
        int g = clamp(((rgb >> 8) & 0xFF) + random.nextInt(7) - 3);
        int b = clamp((rgb & 0xFF) + random.nextInt(7) - 3);
        noisy.setRGB(x, y, 0xFF000000 | (r << 16) | (g << 8) | b);
      }
    }
    var result = VisualDiff.compare(page(), noisy, THRESHOLD, false);
    assertThat(result.diffPixels()).isZero();
  }

  @Test
  void vis003AFewStrayPixelsStayWithinTheRatio() {
    BufferedImage stray = page();
    for (int i = 0; i < 60; i++) {
      stray.setRGB(250 + i % 10, 150 + i / 10, 0xFF000000);
    }
    var result = VisualDiff.compare(page(), stray, THRESHOLD, false);
    assertThat(result.diffPixels()).isEqualTo(60);
    // 60 of 64 000 pixels is under 0.1 %: noise, not a regression.
    assertThat(VisualDiff.withinRatio(60, W * H, MAX_RATIO)).isTrue();
    assertThat(VisualDiff.withinRatio(65, W * H, MAX_RATIO)).isFalse();
  }

  @Test
  void vis001AButtonColourChangeCountsEveryPixelOfTheButton() {
    var result =
        VisualDiff.compare(page(), page(new Color(0xC2, 0x41, 0x0C), 120), THRESHOLD, true);
    assertThat(result.diffPixels()).isEqualTo(120 * 40);
    assertThat(VisualDiff.withinRatio(result.diffPixels(), W * H, MAX_RATIO)).isFalse();
    BufferedImage diff = result.diffImage();
    assertThat(diff.getRGB(41, 121)).isEqualTo(0xFFFF0000);
    assertThat(diff.getRGB(5, 5)).isNotEqualTo(0xFFFF0000);
  }

  @Test
  void vis001AWiderButtonIsALayoutChange() {
    var result =
        VisualDiff.compare(page(), page(new Color(0x1F, 0x5F, 0xA8), 160), THRESHOLD, false);
    assertThat(result.diffPixels()).isEqualTo(40 * 40);
  }

  @Test
  void imagesOfDifferentSizesAreNotComparedPixelByPixel() {
    var result =
        VisualDiff.compare(
            page(), new BufferedImage(W, H + 1, BufferedImage.TYPE_INT_ARGB), THRESHOLD, true);
    assertThat(result.sizeMismatch()).isTrue();
    assertThat(result.diffPixels()).isNull();
    assertThat(result.diffImage()).isNull();
  }

  @Test
  void transparencyIsBlendedOntoWhiteFirst() {
    // Fully transparent black and opaque white look the same on a white page.
    assertThat(VisualDiff.delta(0x00000000, 0xFFFFFFFF)).isZero();
    // Black on white is about 93 % of the largest possible delta: counted at any threshold < 0.96.
    assertThat(VisualDiff.delta(0xFF000000, 0xFFFFFFFF))
        .isCloseTo(0.5053 * 255 * 255, within())
        .isLessThan(VisualDiff.MAX_DELTA);
  }

  @Test
  void theThresholdBoundsArePlaywrights() {
    assertThatThrownBy(() -> VisualDiff.compare(page(), page(), 0, false))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> VisualDiff.compare(page(), page(), 1.01, false))
        .isInstanceOf(IllegalArgumentException.class);
    // At 1 nothing counts, not even black on white.
    BufferedImage black = new BufferedImage(W, H, BufferedImage.TYPE_INT_ARGB);
    black.getGraphics().fillRect(0, 0, W, H);
    assertThat(VisualDiff.compare(page(), black, 1, false).diffPixels()).isZero();
  }

  @Test
  void aPngClaimingAHugeImageIsRefusedBeforeDecoding() {
    byte[] bomb = pngHeaderOnly(100_000, 100_000);
    assertThatThrownBy(() -> VisualImages.decodePng(new ByteArrayInputStream(bomb)))
        .isInstanceOf(VisualImages.InvalidImageException.class)
        .hasMessageContaining("100000x100000");
  }

  @Test
  void bytesThatAreNotAPngAreRefused() {
    assertThatThrownBy(() ->
            VisualImages.decodePng(
                new ByteArrayInputStream("not an image".getBytes(StandardCharsets.UTF_8))))
        .isInstanceOf(VisualImages.InvalidImageException.class);
  }

  @Test
  void encodeAndDecodeRoundTripExactly() throws Exception {
    BufferedImage decoded =
        VisualImages.decodePng(new ByteArrayInputStream(VisualImages.encodePng(page())));
    assertThat(VisualDiff.compare(page(), decoded, THRESHOLD, false).diffPixels()).isZero();
  }

  private static org.assertj.core.data.Offset<Double> within() {
    return org.assertj.core.data.Offset.offset(1.0);
  }

  private static int clamp(int v) {
    return Math.max(0, Math.min(255, v));
  }

  /** A PNG signature and an IHDR chunk with a valid CRC, and nothing else. */
  public static byte[] pngHeaderOnly(int width, int height) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    out.writeBytes(new byte[] {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1A, '\n'});
    ByteBuffer ihdr = ByteBuffer.allocate(17);
    ihdr.put("IHDR".getBytes(StandardCharsets.US_ASCII));
    ihdr.putInt(width).putInt(height).put((byte) 8).put((byte) 6);
    ihdr.put((byte) 0).put((byte) 0).put((byte) 0);
    out.writeBytes(ByteBuffer.allocate(4).putInt(13).array());
    out.writeBytes(ihdr.array());
    CRC32 crc = new CRC32();
    crc.update(ihdr.array());
    out.writeBytes(ByteBuffer.allocate(4).putInt((int) crc.getValue()).array());
    return out.toByteArray();
  }
}
