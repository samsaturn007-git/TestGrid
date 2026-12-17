package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;

/**
 * PRD-15 AC-3 / AI-001 at the source level: the explainer is a leaf. Nothing outside its package
 * uses it or reads its tables, and its own SQL writes only its own tables. With the API tests'
 * before/after table digests, this is why an AI answer can't reach a status, category or gate.
 */
class ExplainerIsolationTest {

  static final Path MAIN = Path.of("src", "main", "java", "dev", "testgrid", "api");
  static final Set<String> OWN_TABLES =
      Set.of(
          "explainer_settings", "explainer_usage", "failure_explanations", "explanation_feedback");

  static List<Path> javaFiles() throws IOException {
    try (Stream<Path> files = Files.walk(MAIN)) {
      return files.filter(p -> p.toString().endsWith(".java")).toList();
    }
  }

  static boolean inExplainer(Path p) {
    return p.startsWith(MAIN.resolve("explainer"));
  }

  @Test
  void nothingOutsideTheExplainerUsesItOrItsTables() throws IOException {
    for (Path file : javaFiles()) {
      if (inExplainer(file)) {
        continue;
      }
      String source = Files.readString(file);
      assertThat(source).as(file.toString()).doesNotContain("dev.testgrid.api.explainer");
      for (String table : OWN_TABLES) {
        assertThat(source).as(file + " mentions " + table).doesNotContain(table);
      }
    }
  }

  @Test
  void theExplainerWritesOnlyItsOwnTablesAndTheAuditLog() throws IOException {
    Pattern write = Pattern.compile("(?i)\\b(?:INSERT\\s+INTO|UPDATE|DELETE\\s+FROM)\\s+([a-z_]+)");
    Set<String> written = new HashSet<>();
    for (Path file : javaFiles()) {
      if (!inExplainer(file)) {
        continue;
      }
      String source = Files.readString(file);
      Matcher m = write.matcher(source);
      while (m.find()) {
        written.add(m.group(1).toLowerCase());
      }
      // The only other writer it calls is the audit log, for the settings change.
      assertThat(source)
          .as(file.toString())
          .doesNotContain(".override(")
          .doesNotContain("Repository failures");
      assertThat(source)
          .as(file.toString())
          .doesNotContain("FailureRepository")
          .doesNotContain("QualityEvaluator")
          .doesNotContain("QuarantineService")
          .doesNotContain("AttemptService");
    }
    // "SET" in the upsert's DO UPDATE has no table name after it; filter SQL keywords out.
    written.removeIf(t -> t.equals("set"));
    assertThat(written).isNotEmpty().isSubsetOf(OWN_TABLES);
  }
}
