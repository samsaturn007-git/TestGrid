package dev.testgrid.api.duration;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.PredictionSource;
import dev.testgrid.api.duration.DurationModel.CaseInput;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** PRD-11 FR-1 (N57, SCHED-002): the fallbacks, in order, and the target's weakest source. */
class DurationModelTest {

  private static final List<CaseInput> CASES =
      List.of(new CaseInput("a", null), new CaseInput("b", 4000), new CaseInput("c", null));

  @Test
  void historyFirst() {
    var p = DurationModel.predict(CASES, Map.of("a", 1000L, "b", 2000L, "c", 3000L), 10_000);
    assertThat(p).isEqualTo(new DurationModel.Prediction(6000, PredictionSource.HISTORY));
  }

  @Test
  void thenTheManifestThenTheSuiteMedianThenTheDefault() {
    // a has history; b falls back to the manifest; c to the median of the known p50s (a, x, y).
    var p = DurationModel.predict(CASES, Map.of("a", 1000L, "x", 5000L, "y", 9000L), 10_000);
    assertThat(p.predictedMs()).isEqualTo(1000 + 4000 + 5000);
    assertThat(p.source()).isEqualTo(PredictionSource.SUITE_MEDIAN);
    var manifestOnly = DurationModel.predict(List.of(new CaseInput("b", 4000)), Map.of(), 10_000);
    assertThat(manifestOnly)
        .isEqualTo(new DurationModel.Prediction(4000, PredictionSource.MANIFEST));
    var nothing = DurationModel.predict(CASES, Map.of(), 10_000);
    assertThat(nothing)
        .isEqualTo(new DurationModel.Prediction(10_000 + 4000 + 10_000, PredictionSource.DEFAULT));
  }

  @Test
  void withNoHistoryTheFallbackIsDeterministic() {
    for (int i = 0; i < 100; i++) {
      assertThat(DurationModel.predict(CASES, Map.of(), 7000))
          .isEqualTo(new DurationModel.Prediction(7000 + 4000 + 7000, PredictionSource.DEFAULT));
    }
  }

  @Test
  void theLowerMedian() {
    assertThat(DurationModel.median(List.of(3L, 1L, 2L))).isEqualTo(2L);
    assertThat(DurationModel.median(List.of(4L, 1L, 3L, 2L))).isEqualTo(2L);
    assertThat(DurationModel.median(List.of())).isNull();
  }
}
