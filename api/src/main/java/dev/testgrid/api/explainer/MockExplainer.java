package dev.testgrid.api.explainer;

import dev.testgrid.api.domain.FailureCategory;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-15 FR-4: the offline explainer. Deterministic, no network, no key: a keyword heuristic over
 * the same evidence a model would get, answering in the same JSON so it takes the same validation
 * path. It exists to run and test the feature without a provider; its agreement with the PRD-07
 * labels measures the pipeline, not a language model (docs/evidence/PRD-15.md).
 *
 * <p>It reads only the evidence's text and facts, never log lines as instructions: whatever a log
 * says, the heuristic below is all that decides. First match wins.
 */
final class MockExplainer implements Explainer {

  static final String MODEL = "mock-ex-v1";
  private static final JsonMapper JSON = JsonMapper.builder().build();

  @Override
  public ExplainerProvider provider() {
    return ExplainerProvider.MOCK;
  }

  @Override
  public String model() {
    return MODEL;
  }

  @Override
  public Result explain(Evidence evidence, String evidenceJson) {
    ExplanationSource group = evidence.sources().getFirst();
    List<ExplanationSource> occurrences =
        evidence.sources().stream()
            .filter(s -> s.kind() == ExplanationSourceKind.OCCURRENCE)
            .toList();
    ExplanationFacts facts = group.facts();
    String errorClass = facts.errorClass();
    int attempts = facts.attempts();
    int engines = facts.engines();
    int occurrenceCount = facts.occurrences();
    StringBuilder all = new StringBuilder(group.text());
    occurrences.forEach(o -> all.append('\n').append(o.text()));
    String text = all.toString();

    FailureCategory category;
    String why;
    if (text.contains("browserType.launch")
        || List.of("BROWSER_LAUNCH", "WORKER_LOST", "WORKER_SHUTDOWN", "NETWORK", "CONFIG")
            .contains(errorClass)) {
      category = FailureCategory.ENVIRONMENT;
      why = "the browser or worker failed before the test could report a result";
    } else if (text.contains("Test timeout of")
        || occurrences.stream().anyMatch(o -> "TIMED_OUT".equals(o.status()))) {
      category = FailureCategory.TIMEOUT;
      why = "the test ran out of time before it finished";
    } else if (facts.passedOnRetry() > 0
        || facts.statusesSeen().contains("FLAKY")
        || !facts.casesLabelledFlaky().isEmpty()) {
      category = FailureCategory.AUTOMATION_FLAKE;
      why = "the same case also passes, on a retry or in its recent history";
    } else if (text.contains("waiting for") && !text.contains("Expected")) {
      category = FailureCategory.TEST_BROKEN;
      why = "an action kept waiting for an element its locator never found";
    } else if (text.contains("Expected") && text.contains("Received") && attempts >= 2) {
      category = FailureCategory.PRODUCT_SUSPECTED;
      why = "an assertion received a different value than expected, in more than one attempt";
    } else {
      category = FailureCategory.UNKNOWN;
      why = "the messages don't match a pattern this heuristic knows";
    }

    List<String> citations = new ArrayList<>();
    citations.add(group.id());
    if (!occurrences.isEmpty()) {
      citations.add(occurrences.getFirst().id());
    }
    String summary =
        occurrenceCount
            + " occurrence(s) of "
            + errorClass
            + " over "
            + attempts
            + " attempt(s) on "
            + engines
            + " engine(s). The cited messages suggest "
            + why
            + ".";
    Map<String, Object> answer = new LinkedHashMap<>();
    answer.put("summary", summary);
    answer.put("suspectedCategory", category.name());
    answer.put("citations", citations);
    answer.put("confidence", category == FailureCategory.UNKNOWN ? 0.2 : attempts >= 2 ? 0.6 : 0.4);
    answer.put(
        "uncertainty",
        "Mock explainer: a keyword heuristic over the cited text, not a language model; it can't"
            + " see screenshots or traces.");
    return new Result.Replied(JSON.writeValueAsString(answer), 0, 0);
  }
}
