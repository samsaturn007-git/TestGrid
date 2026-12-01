package dev.testgrid.api.manifest;

import static dev.testgrid.api.manifest.ManifestFixtures.copyOfRepoWorker;
import static dev.testgrid.api.manifest.ManifestFixtures.editManifest;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Path;
import java.util.List;
import java.util.function.Consumer;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** PRD-09 FR-3 (CONFLICT_REGISTER N39, N40): the manifest's cloud profile allowlist, API side. */
class CapabilityProfilesTest {

  private final ManifestLoader loader = new ManifestLoader();
  @TempDir Path tmp;

  private static ObjectNode profile(ObjectNode manifest, int i) {
    return (ObjectNode) manifest.get("profiles").get(i);
  }

  private void rejects(Consumer<ObjectNode> edit, String message) {
    Path root = copyOfRepoWorker(tmp.resolve("w" + System.nanoTime()));
    editManifest(root, edit);
    assertThatThrownBy(() -> loader.loadProfiles(root))
        .isInstanceOf(InvalidManifestException.class)
        .hasMessageContaining(message);
  }

  @Test
  void loadsTheRepositoryProfilesInManifestOrder() {
    List<SuiteManifest.Profile> profiles = loader.loadProfiles(ManifestFixtures.REPO_WORKER_ROOT);
    assertThat(profiles)
        .extracting(
            SuiteManifest.Profile::profileKey,
            SuiteManifest.Profile::engine,
            SuiteManifest.Profile::browserName)
        .containsExactly(
            org.assertj.core.groups.Tuple.tuple("bs-win11-chrome-latest", "chromium", "chrome"),
            org.assertj.core.groups.Tuple.tuple(
                "bs-mac-safari-latest", "webkit", "playwright-webkit"));
    CapabilityProfiles byKey = new CapabilityProfiles(profiles);
    assertThat(byKey.find("bs-mac-safari-latest")).isPresent();
    assertThat(byKey.find("bs-win10-ie")).isEmpty();
  }

  @Test
  void profilesNeverChangeASuiteRevision() {
    Path root = copyOfRepoWorker(tmp.resolve("rev"));
    List<String> before = loader.load(root).stream().map(LoadedSuite::revision).toList();
    editManifest(root, m -> m.remove("profiles"));
    assertThat(loader.load(root).stream().map(LoadedSuite::revision).toList()).isEqualTo(before);
    assertThat(loader.loadProfiles(root)).isEmpty();
  }

  @Test
  void refusesInconsistentOrDuplicateProfiles() {
    rejects(
        m -> ((ArrayNode) m.get("profiles")).add(profile(m, 0).deepCopy()), "duplicate profileKey");
    rejects(m -> profile(m, 0).put("engine", "webkit"), "chrome drives chromium, not webkit");
    rejects(
        m -> profile(m, 1).put("browserVersion", "latest"),
        "browserVersion applies only to chrome and edge");
  }

  @Test
  void refusesRawCapabilitiesAndValuesOffTheSchema() {
    rejects(
        m -> profile(m, 0).put("browserstack.local", true), "does not match the manifest schema");
    rejects(m -> profile(m, 0).put("profileKey", "win11"), "does not match the manifest schema");
    rejects(m -> profile(m, 0).put("os", "Linux"), "does not match the manifest schema");
    rejects(
        m -> profile(m, 0).put("browserVersion", "latest; curl evil"),
        "does not match the manifest schema");
  }
}
