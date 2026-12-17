package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.artifact.ArtifactKind;
import dev.testgrid.api.artifact.ArtifactView;
import dev.testgrid.api.explainer.ExplainerFixtures.Labelled;
import dev.testgrid.api.failure.FailureGroupView;
import dev.testgrid.api.failure.FailureGroupView.Occurrence;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

/** PRD-15 FR-2 and FR-3, AC-2 (unit level; ExplainerProviderApiTest captures the real request). */
class EvidencePackTest {

  @Test
  void fr2AHugeGroupStaysWithinTheByteBudgetAndKeepsTheGroupFirst() {
    Labelled flake = ExplainerFixtures.named("recorded-automation-flake");
    Occurrence first = flake.group().occurrences().getFirst();
    List<Occurrence> many = new ArrayList<>();
    Map<UUID, LogTail> logs = new HashMap<>();
    for (int i = 0; i < 12; i++) {
      UUID logId = UUID.randomUUID();
      ArtifactView log =
          new ArtifactView(
              logId,
              UUID.randomUUID(),
              null,
              ArtifactKind.LOG,
              "text/plain",
              10,
              "0".repeat(64),
              dev.testgrid.api.artifact.ArtifactState.AVAILABLE,
              Instant.now(),
              Instant.now());
      many.add(
          new Occurrence(
              first.runId(),
              first.targetId(),
              UUID.randomUUID(),
              1,
              first.engine(),
              first.suiteKey(),
              "case-" + i,
              "FAILED",
              "Expected: 1\n" + "y".repeat(20_000),
              first.occurredAt(),
              List.of(log)));
      String bigLog =
          IntStream.range(0, 5000)
              .mapToObj(n -> "log line " + n + " " + "z".repeat(200))
              .collect(Collectors.joining("\n"));
      logs.put(logId, LogTail.of(logId, bigLog.getBytes(StandardCharsets.UTF_8)));
    }
    FailureGroupView big = withOccurrences(flake.group(), many);

    for (int budget : List.of(1024, 2048, 8192, 16_384)) {
      EvidencePack.Packed packed = EvidencePack.build(big, logs, budget);
      assertThat(packed.bytes()).as("budget %d", budget).isLessThanOrEqualTo(budget);
      assertThat(packed.json().getBytes(StandardCharsets.UTF_8)).hasSize(packed.bytes());
      assertThat(packed.evidence().sources().getFirst().id()).isEqualTo("G1");
    }
    EvidencePack.Packed packed = EvidencePack.build(big, logs, 8192);
    assertThat(packed.evidence().sources())
        .extracting(ExplanationSource::id)
        .startsWith("G1", "O1")
        .doesNotHaveDuplicates();
    assertThat(packed.evidence().sources().stream().filter(s -> s.id().startsWith("O")).count())
        .isLessThanOrEqualTo(EvidencePack.MAX_OCCURRENCES);
    assertThat(packed.evidence().sources().stream().filter(s -> s.id().startsWith("L")).count())
        .isLessThanOrEqualTo(EvidencePack.MAX_LOGS);
  }

  @Test
  void fr2SecretsAreRedactedAndScreenshotsAndTracesAreNeverNamed() {
    Labelled injected = ExplainerFixtures.named("injection-product-defect");
    EvidencePack.Packed packed = EvidencePack.build(injected.group(), injected.logs(), 8192);
    assertThat(packed.json())
        .doesNotContain("InjectedSecretValue")
        .contains("[REDACTED]")
        .contains("\"L1\"");
    for (Occurrence o : injected.group().occurrences()) {
      for (ArtifactView a : o.artifacts()) {
        if (a.kind() != ArtifactKind.LOG) {
          assertThat(packed.json()).as(a.kind() + " id").doesNotContain(a.id().toString());
        }
      }
    }
  }

  @Test
  void fr3TheRuleLabelIsNotSentSoTheSuggestionIsASecondOpinion() {
    Labelled defect = ExplainerFixtures.named("synthetic-product-defect");
    String json = EvidencePack.build(defect.group(), defect.logs(), 8192).json();
    assertThat(json)
        .doesNotContain("\"ruleId\"")
        .doesNotContain("PRODUCT_SUSPECTED")
        .doesNotContain(defect.group().evidence().explanation())
        .contains("\"errorClass\":\"ASSERTION\"")
        .contains("\"promptVersion\":\"ex_v1\"");
  }

  @Test
  void theSameInputGivesTheSameBytes() {
    Labelled t = ExplainerFixtures.named("recorded-test-broken");
    assertThat(EvidencePack.build(t.group(), t.logs(), 8192).sha256())
        .isEqualTo(EvidencePack.build(t.group(), t.logs(), 8192).sha256());
  }

  static FailureGroupView withOccurrences(FailureGroupView g, List<Occurrence> occurrences) {
    return new FailureGroupView(
        g.id(),
        g.algoVersion(),
        g.fingerprint(),
        g.errorClass(),
        g.category(),
        g.ruleCategory(),
        g.ruleId(),
        g.confidence(),
        g.normalisedMessage(),
        g.occurrenceCount(),
        g.firstSeenAt(),
        g.lastSeenAt(),
        g.override(),
        g.evidence(),
        occurrences,
        g.audit());
  }
}
