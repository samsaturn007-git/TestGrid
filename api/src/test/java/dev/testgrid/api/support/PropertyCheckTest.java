package dev.testgrid.api.support;

import static dev.testgrid.api.support.PropertyCheck.forAll;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import org.junit.jupiter.api.Test;

/** PRD-11 T3: the property harness itself finds, shrinks and reports a failure, repeatably. */
class PropertyCheckTest {

  private static List<Integer> numbers(Random r) {
    List<Integer> xs = new ArrayList<>();
    for (int i = 0, n = r.nextInt(20); i < n; i++) {
      xs.add(r.nextInt(1_000));
    }
    return xs;
  }

  /** Drop one element, or halve one. */
  private static List<List<Integer>> smaller(List<Integer> xs) {
    List<List<Integer>> out = new ArrayList<>();
    for (int i = 0; i < xs.size(); i++) {
      List<Integer> fewer = new ArrayList<>(xs);
      fewer.remove(i);
      out.add(fewer);
    }
    for (int i = 0; i < xs.size(); i++) {
      if (xs.get(i) > 0) {
        List<Integer> halved = new ArrayList<>(xs);
        halved.set(i, xs.get(i) / 2);
        out.add(halved);
      }
    }
    return out;
  }

  @Test
  void aTruePropertyRunsEveryTry() {
    var report =
        forAll(
            "sums are not negative",
            500,
            PropertyCheckTest::numbers,
            xs -> assertThat(xs.stream().mapToInt(Integer::intValue).sum()).isNotNegative());
    assertThat(report.tries()).isEqualTo(500);
  }

  @Test
  void aFalsePropertyIsShrunkToASmallestCounterexampleAndNamesTheSeed() {
    // False as soon as one element reaches 500; the smallest such list is [500 … 999] halved down
    // as far as it still fails, so a single element in 500..999.
    assertThatThrownBy(() ->
            forAll(
                "every element is below 500",
                500,
                PropertyCheckTest::numbers,
                PropertyCheckTest::smaller,
                xs -> assertThat(xs).allSatisfy(x -> assertThat(x).isLessThan(500))))
        .isInstanceOf(AssertionError.class)
        .hasMessageContaining("property 'every element is below 500' failed on try")
        .hasMessageContaining("replay with -Dtestgrid.prop.seed=")
        .hasMessageMatching("(?s).*smallest failing value: \\[([5-9][0-9]{2})\\].*");
  }

  @Test
  void theSameNameDrawsTheSameValues() {
    List<List<Integer>> first = new ArrayList<>();
    List<List<Integer>> second = new ArrayList<>();
    forAll("repeatable", 50, PropertyCheckTest::numbers, first::add);
    forAll("repeatable", 50, PropertyCheckTest::numbers, second::add);
    assertThat(second).isEqualTo(first).hasSize(50);
    List<List<Integer>> other = new ArrayList<>();
    forAll("another name", 50, PropertyCheckTest::numbers, other::add);
    assertThat(other).isNotEqualTo(first);
  }
}
