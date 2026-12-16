package dev.testgrid.api.auth;

import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.common.Hashing;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.InitializingBean;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Stores the tokens named in the environment ({@link AuthProperties}) as their rows while the
 * context starts, before the web server accepts requests (PRD-08 N33, PRD-12 FR-1). A new value
 * rotates a row; an unset value revokes it, so a token removed from the environment stops working.
 */
@Component
class EnvTokenSeeder implements InitializingBean {

  record Seed(String name, String value, List<String> scopes) {}

  static final List<String> CI_SCOPES = List.of("runs:write", "runs:read", "quality:read");

  /** The dashboard can do what its pages do, except change the scheduler or manage tokens. */
  static final List<String> UI_SCOPES =
      List.of(
          "runs:read",
          "runs:write",
          "quality:read",
          "quarantine:write",
          "policy:write",
          "baseline:write");

  static final List<String> ADMIN_SCOPES = List.of("admin");

  private static final Logger log = LoggerFactory.getLogger(EnvTokenSeeder.class);

  private final AuthProperties properties;
  private final ApiTokenRepository tokens;
  private final AuditRepository audit;
  private final TransactionTemplate tx;

  EnvTokenSeeder(
      AuthProperties properties,
      ApiTokenRepository tokens,
      AuditRepository audit,
      TransactionTemplate tx) {
    this.properties = properties;
    this.tokens = tokens;
    this.audit = audit;
    this.tx = tx;
  }

  List<Seed> seeds() {
    return List.of(
        new Seed("ci", properties.ciToken(), CI_SCOPES),
        new Seed("ui", properties.uiToken(), UI_SCOPES),
        new Seed("admin", properties.adminToken(), ADMIN_SCOPES));
  }

  @Override
  public void afterPropertiesSet() {
    tx.executeWithoutResult(status -> seeds().forEach(this::apply));
  }

  private void apply(Seed seed) {
    String variable = "TESTGRID_" + seed.name().toUpperCase() + "_TOKEN";
    if (!seed.value().isEmpty()) {
      byte[] hash = Hashing.sha256(seed.value().getBytes(StandardCharsets.UTF_8));
      tokens
          .upsert(seed.name(), hash, seed.scopes())
          .ifPresentOrElse(
              change -> {
                audit.record(
                    AuditRepository.SYSTEM_ACTOR,
                    "API_TOKEN_CONFIGURED",
                    "api_token",
                    change.id(),
                    Map.of("name", seed.name(), "scopes", seed.scopes()));
                log.info(
                    "{} token configured from {} scopes={}", seed.name(), variable, seed.scopes());
              },
              () -> log.info("{} token unchanged scopes={}", seed.name(), seed.scopes()));
    } else {
      tokens
          .revoke(seed.name())
          .ifPresentOrElse(
              id -> {
                audit.record(
                    AuditRepository.SYSTEM_ACTOR,
                    "API_TOKEN_REVOKED",
                    "api_token",
                    id,
                    Map.of("name", seed.name(), "why", variable + " is not set"));
                log.info("{} token revoked: {} is not set", seed.name(), variable);
              },
              () -> log.info("no {} token: {} is not set", seed.name(), variable));
    }
  }
}
