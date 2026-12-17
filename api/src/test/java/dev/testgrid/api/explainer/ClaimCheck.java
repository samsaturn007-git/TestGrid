package dev.testgrid.api.explainer;

import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * PRD-15 FR-6 "unsupported claims", mechanically: the checkable terms of a summary (case-key-like
 * names, engine names, error classes, numbers) must each appear in the sources it cites. It can't
 * judge meaning, only that every concrete thing named comes from the cited evidence.
 */
final class ClaimCheck {

  private static final Pattern TERMS =
      Pattern.compile(
          "\\b(?:[a-z0-9]+(?:-[a-z0-9]+)+|chromium|firefox|webkit|[A-Z]{2,}(?:_[A-Z]+)+|\\d+(?:\\.\\d+)?)\\b");
  // Words a summary may use without citing them: the response's own vocabulary.
  private static final Set<String> FREE =
      Set.of("AUTOMATION_FLAKE", "TEST_BROKEN", "PRODUCT_SUSPECTED");

  private ClaimCheck() {}

  static List<String> unsupported(String summary, List<ExplanationSource> cited) {
    StringBuilder corpus = new StringBuilder();
    for (ExplanationSource s : cited) {
      corpus.append(s.text()).append('\n');
      for (Object field :
          new Object[] {s.caseKey(), s.suiteKey(), s.engine(), s.status(), s.attemptNo()}) {
        if (field != null) {
          corpus.append(field).append('\n');
        }
      }
      if (s.engine() != null) {
        corpus.append(s.engine().wireName()).append('\n');
      }
      if (s.facts() != null) {
        corpus.append(s.facts()).append('\n');
      }
    }
    String text = corpus.toString();
    Set<String> missing = new LinkedHashSet<>();
    Matcher m = TERMS.matcher(summary);
    while (m.find()) {
      String term = m.group();
      if (!FREE.contains(term) && !text.contains(term)) {
        missing.add(term);
      }
    }
    return new ArrayList<>(missing);
  }
}
