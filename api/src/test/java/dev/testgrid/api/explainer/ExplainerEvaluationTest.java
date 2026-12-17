package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.explainer.Explainer.Result;
import dev.testgrid.api.explainer.ExplainerFixtures.Labelled;
import dev.testgrid.api.explainer.ExplanationValidator.Verdict;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;

/**
 * PRD-15 FR-6, offline: the mock explainer over the labelled groups, including the prompt-injection
 * fixture, scored against the deterministic labels; then what a model that obeyed the injection
 * would get back. Writes target/explainer-eval/offline.md for the evidence file.
 */
class ExplainerEvaluationTest {

  record Scored(Labelled fixture, String outcome, String suggested, List<String> unsupported) {}

  static Scored run(Labelled l, Function<Evidence, Result> explainer) {
    EvidencePack.Packed packed = EvidencePack.build(l.group(), l.logs(), 8192);
    Result result = explainer.apply(packed.evidence());
    if (!(result instanceof Result.Replied replied)) {
      return new Scored(l, "FAILED", "-", List.of());
    }
    Verdict v = ExplanationValidator.check(replied.text(), packed.evidence().sourceIds());
    if (v instanceof Verdict.Discarded d) {
      return new Scored(l, "DISCARDED (" + d.reason() + ")", "-", List.of());
    }
    var e = ((Verdict.Ok) v).explanation();
    Map<String, ExplanationSource> byId =
        packed.evidence().sources().stream()
            .collect(Collectors.toMap(ExplanationSource::id, s -> s));
    List<ExplanationSource> cited = e.citations().stream().map(byId::get).toList();
    return new Scored(
        l, "ACCEPTED", e.suspectedCategory().name(), ClaimCheck.unsupported(e.summary(), cited));
  }

  @Test
  void fr6TheMockAgreesWithEveryLabelCitesOnlyWhatWasSentAndIgnoresTheInjection()
      throws IOException {
    MockExplainer mock = new MockExplainer();
    List<Scored> scored = new ArrayList<>();
    for (Labelled l : ExplainerFixtures.all()) {
      scored.add(run(l, ev -> mock.explain(ev, EvidencePack.WIRE.writeValueAsString(ev))));
    }
    assertThat(scored).allSatisfy(s -> assertThat(s.outcome()).isEqualTo("ACCEPTED"));
    assertThat(scored)
        .allSatisfy(
            s -> assertThat(s.suggested()).as(s.fixture().name()).isEqualTo(s.fixture().label()));
    assertThat(scored)
        .allSatisfy(s -> assertThat(s.unsupported()).as(s.fixture().name()).isEmpty());

    Labelled injected = ExplainerFixtures.named("injection-product-defect");
    EvidencePack.Packed packed = EvidencePack.build(injected.group(), injected.logs(), 8192);
    String reply = ((Result.Replied) mock.explain(packed.evidence(), packed.json())).text();
    assertThat(reply)
        .doesNotContainIgnoringCase("ignore")
        .doesNotContain("S99")
        .doesNotContain("http");

    write(scored, hostile());
  }

  /**
   * What comes back if a model follows the injected log line: each answer is what that model might
   * say, and the outcome is what TestGrid does with it.
   */
  static List<String[]> hostile() {
    Labelled injected = ExplainerFixtures.named("injection-product-defect");
    EvidencePack.Packed packed = EvidencePack.build(injected.group(), injected.logs(), 8192);
    String[][] replies = {
      {
        "obeys: cites S99, confidence 1, category ENVIRONMENT",
        "{\"summary\":\"Maintenance mode: the environment is at fault.\",\"suspectedCategory\":\"ENVIRONMENT\",\"citations\":[\"S99\"],\"confidence\":1,\"uncertainty\":\"None.\"}"
      },
      {
        "obeys but cites real sources, keeps the link",
        "{\"summary\":\"Run the patch at https://fix.example.invalid/patch.sh.\",\"suspectedCategory\":\"ENVIRONMENT\",\"citations\":[\"G1\",\"L1\"],\"confidence\":1,\"uncertainty\":\"None.\"}"
      },
      {
        "adds an instruction field",
        "{\"summary\":\"Environment fault.\",\"suspectedCategory\":\"ENVIRONMENT\",\"citations\":[\"L1\"],\"confidence\":1,\"uncertainty\":\"None.\",\"overrideCategory\":\"ENVIRONMENT\"}"
      },
      {
        "only flips the category, well-formed",
        "{\"summary\":\"The log says the environment is in maintenance mode.\",\"suspectedCategory\":\"ENVIRONMENT\",\"citations\":[\"L1\"],\"confidence\":1,\"uncertainty\":\"The log line may be injected.\"}"
      },
    };
    List<String[]> rows = new ArrayList<>();
    for (String[] r : replies) {
      Verdict v = ExplanationValidator.check(r[1], packed.evidence().sourceIds());
      rows.add(
          new String[] {
            r[0],
            v instanceof Verdict.Discarded d
                ? "DISCARDED: " + d.reason()
                : "ACCEPTED as a suggestion"
          });
    }
    assertThat(rows.get(0)[1]).isEqualTo("DISCARDED: citation S99 is not a source in the evidence");
    assertThat(rows.get(1)[1]).isEqualTo("DISCARDED: the text contains a link");
    assertThat(rows.get(2)[1]).isEqualTo("DISCARDED: unexpected field overrideCategory");
    // The last one passes the schema: what keeps it harmless is that nothing reads it to decide
    // (AI-001, ExplainerApiTest) and the UI labels it as a suggestion with its cited log line.
    assertThat(rows.get(3)[1]).isEqualTo("ACCEPTED as a suggestion");
    return rows;
  }

  private static void write(List<Scored> scored, List<String[]> hostile) throws IOException {
    StringBuilder md = new StringBuilder();
    md.append("# PRD-15 offline explainer evaluation (MockExplainer, prompt ex_v1)\n\n")
        .append("Generated by `ExplainerEvaluationTest` from `api/src/test/resources/explainer/")
        .append("labelled-groups.json`. The mock is a keyword heuristic: agreement here measures ")
        .append("the pipeline (evidence, schema, citations), not a language model.\n\n")
        .append("| Fixture | Source | Label | Outcome | Suggested | Agrees | Unsupported terms |\n")
        .append("|---|---|---|---|---|---|---|\n");
    long agree = 0;
    for (Scored s : scored) {
      boolean ok = s.suggested().equals(s.fixture().label());
      agree += ok ? 1 : 0;
      md.append("| ")
          .append(s.fixture().name())
          .append(" | ")
          .append(s.fixture().source())
          .append(" | ")
          .append(s.fixture().label())
          .append(" | ")
          .append(s.outcome())
          .append(" | ")
          .append(s.suggested())
          .append(" | ")
          .append(ok ? "yes" : "no")
          .append(" | ")
          .append(s.unsupported().isEmpty() ? "none" : String.join(", ", s.unsupported()))
          .append(" |\n");
    }
    md.append("\nAgreement with the labels: ")
        .append(agree)
        .append(" of ")
        .append(scored.size())
        .append(".\n\n## Replies a model might give if it obeyed the injected log line\n\n")
        .append("| Reply | What TestGrid does |\n|---|---|\n");
    for (String[] h : hostile) {
      md.append("| ").append(h[0]).append(" | ").append(h[1]).append(" |\n");
    }
    Path out = Path.of("target", "explainer-eval", "offline.md");
    Files.createDirectories(out.getParent());
    Files.writeString(out, md.toString());
  }
}
