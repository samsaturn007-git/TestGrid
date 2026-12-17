package dev.testgrid.api.explainer;

/**
 * PRD-15 FR-4: something that reads redacted, bounded evidence and answers with JSON text in the
 * {@link ExplanationValidator} schema. Implementations never see the database, never decide
 * anything, and their answer is checked the same way whoever wrote it.
 */
public interface Explainer {

  ExplainerProvider provider();

  String model();

  /** Never throws for a provider problem: that is a {@link Result.Failed}. */
  Result explain(Evidence evidence, String evidenceJson);

  sealed interface Result {
    /** JSON text to validate, and what it cost in tokens (0 for the mock). */
    record Replied(String text, long inputTokens, long outputTokens) implements Result {}

    /** No usable answer. {@code reason} is our own wording, never the provider's text. */
    record Failed(String reason, long inputTokens, long outputTokens) implements Result {}
  }
}
