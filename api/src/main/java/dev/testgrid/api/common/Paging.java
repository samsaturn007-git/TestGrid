package dev.testgrid.api.common;

/** Keyset paging helpers shared by the list endpoints. */
public final class Paging {

  private Paging() {}

  /**
   * How many rows to fetch for a page of {@code size}: one extra row says whether another page
   * exists, without a count(*). Callers validate {@code size} against the request first; the bound
   * is checked again here, next to the addition, so it can't overflow whatever a caller does.
   */
  public static int lookahead(int size, int max) {
    if (size < 1 || size > max) {
      throw new IllegalArgumentException("page size " + size + " is outside 1.." + max);
    }
    return size + 1;
  }
}
