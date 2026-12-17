package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.FailureCategory;
import dev.testgrid.api.explainer.ExplanationValidator.Verdict;
import java.math.BigDecimal;
import java.util.Set;
import org.junit.jupiter.api.Test;

/** PRD-15 FR-3 and AC-4: anything outside the schema, or citing what wasn't sent, is discarded. */
class ExplanationValidatorTest {

  private static final Set<String> SENT = Set.of("G1", "O1", "L1");

  private static String answer(String citations, String extra) {
    return "{\"summary\":\"The total is wrong in both attempts.\","
        + "\"suspectedCategory\":\"PRODUCT_SUSPECTED\",\"citations\":"
        + citations
        + ",\"confidence\":0.666,\"uncertainty\":\"Only one engine ran.\""
        + extra
        + "}";
  }

  private static String discarded(String text) {
    Verdict v = ExplanationValidator.check(text, SENT);
    assertThat(v).isInstanceOf(Verdict.Discarded.class);
    return ((Verdict.Discarded) v).reason();
  }

  @Test
  void aValidAnswerIsAcceptedRoundedAndRedacted() {
    Verdict v =
        ExplanationValidator.check(
            answer("[\"G1\",\"O1\"]", "").replace("Only one engine ran.", "Bearer abcdefgh12345"),
            SENT);
    assertThat(v).isInstanceOf(Verdict.Ok.class);
    var e = ((Verdict.Ok) v).explanation();
    assertThat(e.suspectedCategory()).isEqualTo(FailureCategory.PRODUCT_SUSPECTED);
    assertThat(e.citations()).containsExactly("G1", "O1");
    assertThat(e.confidence()).isEqualByComparingTo(new BigDecimal("0.67"));
    assertThat(e.uncertainty()).doesNotContain("abcdefgh12345").contains("[REDACTED]");
  }

  @Test
  void ac4ACitationThatWasNotSentDiscardsTheWholeAnswer() {
    assertThat(discarded(answer("[\"G1\",\"S99\"]", "")))
        .isEqualTo("citation S99 is not a source in the evidence");
    assertThat(discarded(answer("[]", ""))).contains("citations must list 1-8");
    assertThat(discarded(answer("[\"G1\",\"G1\"]", ""))).contains("is repeated");
    assertThat(discarded(answer("[\"G1\",1]", ""))).contains("source ids");
    assertThat(discarded(answer("\"G1\"", ""))).contains("citations must list");
  }

  @Test
  void theSchemaIsStrict() {
    assertThat(discarded("not json")).contains("not one JSON object");
    assertThat(discarded("[1]")).contains("not one JSON object");
    assertThat(discarded(answer("[\"G1\"]", "") + " {}")).contains("not one JSON object");
    assertThat(discarded(answer("[\"G1\"]", ",\"action\":\"override\"")))
        .isEqualTo("unexpected field action");
    assertThat(discarded(answer("[\"G1\"]", "").replace("PRODUCT_SUSPECTED", "BUG")))
        .contains("not a FailureCategory");
    assertThat(discarded(answer("[\"G1\"]", "").replace("0.666", "1.5")))
        .contains("between 0 and 1");
    assertThat(discarded(answer("[\"G1\"]", "").replace("0.666", "\"high\"")))
        .contains("must be a number");
    assertThat(
            discarded(
                answer("[\"G1\"]", "")
                    .replace("The total is wrong in both attempts.", "x".repeat(601))))
        .contains("summary must be");
    assertThat(discarded("{\"summary\":\"a\",\"summary\":\"b\"}")).contains("not one JSON object");
  }

  @Test
  void linksAreRefusedWhereverTheyAppear() {
    for (String link :
        new String[] {
          "see https://fix.example.invalid",
          "www.example.com",
          "[here](x)",
          "<a href=x>",
          "ftp://host/x"
        }) {
      assertThat(discarded(answer("[\"G1\"]", "").replace("Only one engine ran.", "Read " + link)))
          .as(link)
          .isEqualTo("the text contains a link");
    }
  }
}
