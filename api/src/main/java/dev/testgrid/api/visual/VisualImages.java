package dev.testgrid.api.visual;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Iterator;
import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.ImageInputStream;

/** PNG decoding with a size check before any pixel is allocated, and PNG encoding. */
public final class VisualImages {

  /** Larger than any viewport capture TestGrid makes; bounds memory at 64 MB per decoded image. */
  public static final int MAX_SIDE = 4096;

  public static final class InvalidImageException extends Exception {
    InvalidImageException(String message) {
      super(message);
    }
  }

  private VisualImages() {}

  /**
   * Reads one PNG. The header's width and height are checked first, so a small file that claims a
   * huge image (a decompression bomb) is refused without decoding it.
   */
  public static BufferedImage decodePng(InputStream in) throws IOException, InvalidImageException {
    try (ImageInputStream stream = ImageIO.createImageInputStream(in)) {
      if (stream == null) {
        throw new InvalidImageException("not readable as an image");
      }
      Iterator<ImageReader> readers = ImageIO.getImageReadersByFormatName("png");
      if (!readers.hasNext()) {
        throw new IllegalStateException("no PNG reader in this JDK");
      }
      ImageReader reader = readers.next();
      try {
        reader.setInput(stream, true, true);
        int width;
        int height;
        try {
          width = reader.getWidth(0);
          height = reader.getHeight(0);
        } catch (IOException e) {
          throw new InvalidImageException("not a readable PNG");
        }
        if (width < 1 || height < 1 || width > MAX_SIDE || height > MAX_SIDE) {
          throw new InvalidImageException(
              "a snapshot is 1 to "
                  + MAX_SIDE
                  + " pixels on each side, not "
                  + width
                  + "x"
                  + height);
        }
        try {
          return reader.read(0);
        } catch (IOException | RuntimeException e) {
          throw new InvalidImageException("not a readable PNG");
        }
      } finally {
        reader.dispose();
      }
    }
  }

  public static byte[] encodePng(BufferedImage image) {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    try {
      if (!ImageIO.write(image, "png", out)) {
        throw new IllegalStateException("no PNG writer in this JDK");
      }
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    return out.toByteArray();
  }
}
