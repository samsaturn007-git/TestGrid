package dev.testgrid.api.support;

import java.util.List;
import java.util.Random;
import java.util.function.Consumer;
import java.util.function.Function;

/**
 * PRD-11 T3 (CONFLICT_REGISTER N60): a small property-based test harness on plain JUnit, in place
 * of a library. {@link #forAll} draws {@code tries} random values, runs the property on each, and
 * when one fails, shrinks it to a smaller value that still fails and reports both with the seed.
 *
 * <p>The runs are deterministic: try i of a property uses a seed derived from the property's name
 * and i, so CI and a laptop check the same values, and a failure can be replayed. To explore new
 * values, set {@code -Dtestgrid.prop.seed=<n>}; to run more of them, {@code
 * -Dtestgrid.prop.tries=<n>} (it replaces the property's own count).
 */
public final class PropertyCheck {

  /** Upper limit on shrink steps, so a shrinker that never ends can't hang the build. */
  private static final int MAX_SHRINK_STEPS = 2_000;

  private PropertyCheck() {}

  /** A generator: one random value per call, using only the {@link Random} it is given. */
  public interface Gen<T> extends Function<Random, T> {}

  /** Candidate values strictly "smaller" than the given one, most promising first. */
  public interface Shrinker<T> extends Function<T, List<T>> {}

  /** The result of {@link #forAll}: how many values were checked. */
  public record Report(String property, int tries, long baseSeed) {}

  /** Runs {@code property} on {@code tries} values without shrinking. */
  public static <T> Report forAll(String name, int tries, Gen<T> gen, Consumer<T> property) {
    return forAll(name, tries, gen, value -> List.of(), property);
  }

  public static <T> Report forAll(
      String name, int tries, Gen<T> gen, Shrinker<T> shrinker, Consumer<T> property) {
    long base = baseSeed(name);
    int count = Integer.getInteger("testgrid.prop.tries", tries);
    for (int i = 0; i < count; i++) {
      long seed = seed(base, i);
      T value = gen.apply(new Random(seed));
      AssertionError failure = failure(property, value);
      if (failure != null) {
        Shrunk<T> smallest = shrink(value, failure, shrinker, property);
        AssertionError error =
            new AssertionError(
                "property '"
                    + name
                    + "' failed on try "
                    + i
                    + " of "
                    + count
                    + " (base seed "
                    + base
                    + ", seed "
                    + seed
                    + "; replay with -Dtestgrid.prop.seed="
                    + base
                    + ")\n  after "
                    + smallest.steps()
                    + " shrink step(s), smallest failing value: "
                    + smallest.value()
                    + "\n  original value: "
                    + value
                    + "\n  failure: "
                    + smallest.failure().getMessage(),
                smallest.failure());
        throw error;
      }
    }
    return new Report(name, count, base);
  }

  /** The property's own failure, or null if it held. Only assertion failures count. */
  private static <T> AssertionError failure(Consumer<T> property, T value) {
    try {
      property.accept(value);
      return null;
    } catch (AssertionError e) {
      return e;
    }
  }

  private record Shrunk<T>(T value, AssertionError failure, int steps) {}

  /** Greedy: take the first smaller candidate that still fails, and start again from it. */
  private static <T> Shrunk<T> shrink(
      T value, AssertionError failure, Shrinker<T> shrinker, Consumer<T> property) {
    T current = value;
    AssertionError currentFailure = failure;
    int steps = 0;
    boolean progressed = true;
    while (progressed && steps < MAX_SHRINK_STEPS) {
      progressed = false;
      for (T candidate : shrinker.apply(current)) {
        AssertionError f = failure(property, candidate);
        if (f != null) {
          current = candidate;
          currentFailure = f;
          steps++;
          progressed = true;
          break;
        }
      }
    }
    return new Shrunk<>(current, currentFailure, steps);
  }

  static long baseSeed(String name) {
    String override = System.getProperty("testgrid.prop.seed");
    if (override != null && !override.isBlank()) {
      return Long.parseLong(override.strip());
    }
    // A stable hash of the name: String.hashCode is specified, so it is the same on every JVM.
    return name.hashCode() * 0x9E3779B97F4A7C15L;
  }

  /** SplitMix64 of (base, i): neighbouring tries get unrelated seeds. */
  static long seed(long base, int i) {
    long z = base + (i + 1) * 0x9E3779B97F4A7C15L;
    z = (z ^ (z >>> 30)) * 0xBF58476D1CE4E5B9L;
    z = (z ^ (z >>> 27)) * 0x94D049BB133111EBL;
    return z ^ (z >>> 31);
  }
}
