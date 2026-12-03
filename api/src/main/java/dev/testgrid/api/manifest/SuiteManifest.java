package dev.testgrid.api.manifest;

import java.util.List;

/** Typed view of worker/manifest/suites.json, read only after JSON Schema validation passed. */
public record SuiteManifest(int schemaVersion, List<Suite> suites, List<Profile> profiles) {

  /** {@code profiles} is optional in the file; absent means no cloud profile. */
  public List<Profile> profilesOrEmpty() {
    return profiles == null ? List.of() : profiles;
  }

  /**
   * A PRD-09 capability profile (CONFLICT_REGISTER N39, N40): one allowlisted cloud platform. The
   * client names it by {@code profileKey}; {@code engine} is the Playwright engine it drives, used
   * to launch it, never to label it.
   */
  public record Profile(
      String profileKey,
      String provider,
      String displayName,
      String engine,
      String os,
      String osVersion,
      String browserName,
      String browserVersion) {}

  public record Suite(
      String suiteKey,
      String displayName,
      Boolean enabled,
      List<String> specFiles,
      List<String> allowedEngines,
      int timeoutMs,
      int playwrightRetries,
      String baseUrlRef,
      List<String> fixtureModes,
      List<Case> cases) {

    public boolean isEnabled() {
      return enabled == null || enabled;
    }
  }

  public record Case(
      String caseKey, String title, String tag, boolean critical, Integer expectedDurationMs) {}
}
