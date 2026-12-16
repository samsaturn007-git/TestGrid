package dev.testgrid.api.visual;

/** Contracts §2.1 {@code VisualReview} (PRD-14): set once, from {@code PENDING}. */
public enum VisualReview {
  NOT_NEEDED,
  PENDING,
  APPROVED,
  REJECTED
}
