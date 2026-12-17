package dev.testgrid.api.auth;

import java.util.Arrays;
import java.util.Collection;
import java.util.Optional;

/**
 * Contracts §3 {@code api_tokens.scopes}. PRD-08 had the first three; PRD-12 FR-1 adds the
 * quarantine, policy and admin scopes; PRD-14 FR-4 adds baseline:write. {@code admin} grants every
 * other scope.
 */
public enum ApiScope {
  RUNS_READ("runs:read"),
  RUNS_WRITE("runs:write"),
  QUALITY_READ("quality:read"),
  QUARANTINE_WRITE("quarantine:write"),
  POLICY_WRITE("policy:write"),
  BASELINE_WRITE("baseline:write"),
  ADMIN("admin");

  private final String wire;

  ApiScope(String wire) {
    this.wire = wire;
  }

  public String wire() {
    return wire;
  }

  public static Optional<ApiScope> fromWire(String wire) {
    return Arrays.stream(values()).filter(s -> s.wire.equals(wire)).findFirst();
  }

  /** True when {@code held} (wire names) contains this scope or {@code admin}. */
  public boolean grantedBy(Collection<String> held) {
    return held.contains(wire) || held.contains(ADMIN.wire);
  }
}
