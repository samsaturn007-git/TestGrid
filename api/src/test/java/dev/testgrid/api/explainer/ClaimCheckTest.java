package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.explainer.ExplainerFixtures.Labelled;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The FR-6 unsupported-claims check flags what the cited sources don't contain. */
class ClaimCheckTest {

  @Test
  void namesAndNumbersOutsideTheCitedSourcesAreFlagged() {
    Labelled t = ExplainerFixtures.named("recorded-test-broken");
    List<ExplanationSource> sources =
        EvidencePack.build(t.group(), t.logs(), 8192).evidence().sources();
    List<ExplanationSource> g1 = sources.subList(0, 1);
    List<ExplanationSource> g1o1 = sources.subList(0, 2);
    assertThat(ClaimCheck.unsupported("card-declined failed on webkit after 5000ms", g1o1))
        .isEmpty();
    assertThat(
            ClaimCheck.unsupported("card-declined failed on firefox in 3 runs of payment-api", g1))
        .contains("card-declined", "firefox", "payment-api");
  }
}
