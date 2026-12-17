package dev.testgrid.api.explainer;

import dev.testgrid.api.common.Redactor;
import dev.testgrid.api.domain.FailureCategory;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import tools.jackson.core.JacksonException;
import tools.jackson.core.StreamReadFeature;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-15 FR-3: the response schema, checked strictly on whatever came back, mock or model. A
 * response that fails any check is discarded whole; nothing of its text is kept or shown.
 *
 * <ul>
 *   <li>exactly {@code summary, suspectedCategory, citations, confidence, uncertainty};
 *   <li>{@code summary} 1–600 characters, {@code uncertainty} 1–300, neither with a URL or a
 *       control character other than a line break;
 *   <li>{@code suspectedCategory} a {@code FailureCategory};
 *   <li>{@code citations} 1–8 distinct ids, <b>every one a source that was sent</b>;
 *   <li>{@code confidence} a number in [0, 1], stored to two decimals.
 * </ul>
 *
 * Accepted text is redacted once more before it is stored, in case the model echoed something.
 */
final class ExplanationValidator {

  static final int MAX_SUMMARY = 600;
  static final int MAX_UNCERTAINTY = 300;
  static final int MAX_CITATIONS = 8;

  private static final Set<String> FIELDS =
      Set.of("summary", "suspectedCategory", "citations", "confidence", "uncertainty");
  // A link in a suggestion is either noise or an injection trying to send the reader somewhere.
  private static final Pattern URL =
      Pattern.compile("(?i)\\b(?:[a-z][a-z0-9+.-]*://|www\\.)|\\]\\(|<a\\s");
  private static final Pattern CONTROL = Pattern.compile("[\\p{Cntrl}&&[^\\n]]");

  private static final JsonMapper STRICT =
      JsonMapper.builder()
          .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
          .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
          .build();

  record Accepted(
      String summary,
      FailureCategory suspectedCategory,
      List<String> citations,
      BigDecimal confidence,
      String uncertainty) {}

  sealed interface Verdict {
    record Ok(Accepted explanation) implements Verdict {}

    record Discarded(String reason) implements Verdict {}
  }

  private ExplanationValidator() {}

  static Verdict check(String text, Set<String> sourceIds) {
    JsonNode root;
    try {
      root = STRICT.readTree(text == null ? "" : text.strip());
    } catch (JacksonException e) {
      return discard("the response is not one JSON object");
    }
    if (root == null || !root.isObject()) {
      return discard("the response is not one JSON object");
    }
    List<String> unknown = new ArrayList<>();
    root.propertyNames()
        .forEach(name -> {
          if (!FIELDS.contains(name)) {
            unknown.add(name);
          }
        });
    if (!unknown.isEmpty()) {
      return discard("unexpected field " + safe(unknown.getFirst()));
    }
    for (String field : FIELDS) {
      if (!root.has(field) || root.get(field).isNull()) {
        return discard("missing field " + field);
      }
    }

    String summary = text(root.get("summary"));
    if (summary == null || summary.isEmpty() || summary.length() > MAX_SUMMARY) {
      return discard("summary must be text of 1-" + MAX_SUMMARY + " characters");
    }
    String uncertainty = text(root.get("uncertainty"));
    if (uncertainty == null || uncertainty.isEmpty() || uncertainty.length() > MAX_UNCERTAINTY) {
      return discard("uncertainty must be text of 1-" + MAX_UNCERTAINTY + " characters");
    }
    if (URL.matcher(summary).find() || URL.matcher(uncertainty).find()) {
      return discard("the text contains a link");
    }
    if (CONTROL.matcher(summary).find() || CONTROL.matcher(uncertainty).find()) {
      return discard("the text contains control characters");
    }

    JsonNode categoryNode = root.get("suspectedCategory");
    FailureCategory category = null;
    if (categoryNode.isString()) {
      for (FailureCategory c : FailureCategory.values()) {
        if (c.name().equals(categoryNode.asString())) {
          category = c;
        }
      }
    }
    if (category == null) {
      return discard("suspectedCategory is not a FailureCategory");
    }

    JsonNode citationsNode = root.get("citations");
    if (!citationsNode.isArray()
        || citationsNode.isEmpty()
        || citationsNode.size() > MAX_CITATIONS) {
      return discard("citations must list 1-" + MAX_CITATIONS + " source ids");
    }
    LinkedHashSet<String> citations = new LinkedHashSet<>();
    for (JsonNode c : citationsNode) {
      if (!c.isString()) {
        return discard("citations must be source ids");
      }
      String id = c.asString();
      if (!sourceIds.contains(id)) {
        return discard("citation " + safe(id) + " is not a source in the evidence");
      }
      if (!citations.add(id)) {
        return discard("citation " + safe(id) + " is repeated");
      }
    }

    JsonNode confidenceNode = root.get("confidence");
    if (!confidenceNode.isNumber()) {
      return discard("confidence must be a number");
    }
    BigDecimal confidence = confidenceNode.decimalValue();
    if (confidence.signum() < 0 || confidence.compareTo(BigDecimal.ONE) > 0) {
      return discard("confidence must be between 0 and 1");
    }

    return new Verdict.Ok(
        new Accepted(
            Redactor.redact(summary),
            category,
            List.copyOf(citations),
            confidence.setScale(2, RoundingMode.HALF_UP),
            Redactor.redact(uncertainty)));
  }

  private static String text(JsonNode node) {
    return node.isString() ? node.asString().strip() : null;
  }

  /** A model-chosen token inside our own reason: short, plain, never markup or a secret. */
  private static String safe(String value) {
    String plain = value.replaceAll("[^A-Za-z0-9_-]", "?");
    return plain.length() <= 24 ? plain : plain.substring(0, 24) + "…";
  }

  private static Verdict discard(String reason) {
    return new Verdict.Discarded(reason);
  }
}
