package dev.testgrid.api.manifest;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.function.Supplier;

/**
 * The manifest's cloud profiles by key, in manifest order (PRD-09 FR-3). Loaded on first use, so an
 * invalid manifest fails startup in {@link ManifestSeeder} (which also checks the profiles), with
 * the field named, rather than while the context is still being built.
 */
public final class CapabilityProfiles {

  private final Supplier<List<SuiteManifest.Profile>> source;
  private volatile Map<String, SuiteManifest.Profile> byKey;

  public CapabilityProfiles(Supplier<List<SuiteManifest.Profile>> source) {
    this.source = source;
  }

  public CapabilityProfiles(List<SuiteManifest.Profile> profiles) {
    this(() -> profiles);
  }

  private Map<String, SuiteManifest.Profile> byKey() {
    Map<String, SuiteManifest.Profile> loaded = byKey;
    if (loaded == null) {
      Map<String, SuiteManifest.Profile> map = new LinkedHashMap<>();
      source.get().forEach(p -> map.put(p.profileKey(), p));
      byKey = loaded = Collections.unmodifiableMap(map);
    }
    return loaded;
  }

  public Optional<SuiteManifest.Profile> find(String profileKey) {
    return Optional.ofNullable(byKey().get(profileKey));
  }

  public List<SuiteManifest.Profile> all() {
    return List.copyOf(byKey().values());
  }
}
