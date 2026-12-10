package dev.testgrid.api.auth;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.common.Hashing;
import dev.testgrid.api.support.PostgresTestcontainer;
import dev.testgrid.api.support.TestTokens;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * CONFLICT_REGISTER N33, PRD-12 FR-1: environment tokens are stored as hashes, rotated and revoked
 * from the env, and every endpoint names its scope (SEC-001).
 */
@SpringBootTest(properties = "testgrid.auth.ci-token=" + EnvTokenSeederTest.TOKEN)
@Import(PostgresTestcontainer.class)
class EnvTokenSeederTest {

  static final String TOKEN = "test-only-seeded-ci-token-0123456789abcdef";
  private static final String ROTATED = "test-only-rotated-ci-token-0123456789abcdef";

  @Autowired JdbcClient jdbc;
  @Autowired ApiTokenRepository tokens;
  @Autowired AuditRepository audit;
  @Autowired TransactionTemplate tx;

  private EnvTokenSeeder seeder(String token) {
    return new EnvTokenSeeder(
        new AuthProperties(token, "", TestTokens.ADMIN, java.util.List.of()), tokens, audit, tx);
  }

  private Map<String, Object> ciRow() {
    return jdbc.sql(
            "SELECT token_hash, array_to_string(scopes, ' ') AS scopes, revoked_at FROM api_tokens"
                + " WHERE name = 'ci'")
        .query()
        .singleRow();
  }

  private long audits(String action) {
    return jdbc.sql("SELECT count(*) FROM audit_events WHERE action = :a")
        .param("a", action)
        .query(Long.class)
        .single();
  }

  @BeforeEach
  void startFromTheConfiguredToken() {
    seeder(TOKEN).afterPropertiesSet();
  }

  @Test
  void startupStoresOnlyTheHashWithTheCiScopes() {
    Map<String, Object> row = ciRow();
    assertThat((byte[]) row.get("token_hash"))
        .isEqualTo(Hashing.sha256(TOKEN.getBytes(StandardCharsets.UTF_8)));
    assertThat(row.get("scopes")).isEqualTo("runs:write runs:read quality:read");
    assertThat(row.get("revoked_at")).isNull();
    String everything =
        jdbc.sql("SELECT string_agg(t::text, '|') FROM api_tokens t").query(String.class).single();
    assertThat(everything).doesNotContain(TOKEN);
  }

  @Test
  void anUnchangedTokenWritesNothing() {
    long before = audits("API_TOKEN_CONFIGURED");
    seeder(TOKEN).afterPropertiesSet();
    assertThat(audits("API_TOKEN_CONFIGURED")).isEqualTo(before);
  }

  @Test
  void aNewValueRotatesAndAnUnsetValueRevokes() {
    long configured = audits("API_TOKEN_CONFIGURED");
    seeder(ROTATED).afterPropertiesSet();
    assertThat((byte[]) ciRow().get("token_hash"))
        .isEqualTo(Hashing.sha256(ROTATED.getBytes(StandardCharsets.UTF_8)));
    assertThat(tokens.findByHash(Hashing.sha256(TOKEN.getBytes(StandardCharsets.UTF_8)))).isEmpty();
    assertThat(audits("API_TOKEN_CONFIGURED")).isEqualTo(configured + 1);

    long revoked = audits("API_TOKEN_REVOKED");
    seeder("").afterPropertiesSet();
    assertThat(ciRow().get("revoked_at")).isNotNull();
    assertThat(audits("API_TOKEN_REVOKED")).isEqualTo(revoked + 1);
    seeder("").afterPropertiesSet();
    assertThat(audits("API_TOKEN_REVOKED")).isEqualTo(revoked + 1);
  }

  @Test
  void aWeakOrMalformedTokenStopsStartup() {
    for (String bad : List.of("short", "has a space in it 0123456789abcdef", "x".repeat(257))) {
      assertThatThrownBy(() -> new AuthProperties(bad, "", "", List.of()))
          .isInstanceOf(IllegalArgumentException.class)
          .hasMessageNotContaining(bad);
      assertThatThrownBy(() -> new AuthProperties("", "", bad, List.of()))
          .isInstanceOf(IllegalArgumentException.class)
          .hasMessageNotContaining(bad);
    }
    // The UI token goes into HTML and the nginx config: URL-safe characters only.
    assertThatThrownBy(
            () -> new AuthProperties("", "quote'in-it-0123456789abcdef0123456789", "", List.of()))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> new AuthProperties("", "", "", List.of("javascript:alert(1)")))
        .isInstanceOf(IllegalArgumentException.class);
    assertThat(new AuthProperties(TOKEN, TOKEN, TOKEN, List.of()).toString()).doesNotContain(TOKEN);
  }

  @Test
  void sec001EveryEndpointNamesItsScope() {
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/projects/p/runs"))
        .contains(ApiScope.RUNS_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/runs/r/rerun"))
        .contains(ApiScope.RUNS_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/runs/r/cancel"))
        .contains(ApiScope.RUNS_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/runs/r/quality"))
        .contains(ApiScope.QUALITY_READ);
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/runs/r")).contains(ApiScope.RUNS_READ);
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/runs/r/events"))
        .contains(ApiScope.RUNS_READ);
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/artifacts/a"))
        .contains(ApiScope.RUNS_READ);
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/artifacts/a/links"))
        .contains(ApiScope.RUNS_READ);
    // The content link carries its own HMAC proof (PRD-06 FR-4).
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/artifacts/a/content")).isEmpty();
    assertThat(ApiAccessPolicy.requiredScope("PUT", "/api/v1/projects/p/quality-policy"))
        .contains(ApiScope.POLICY_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("PUT", "/api/v1/failure-groups/g/override"))
        .contains(ApiScope.POLICY_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/projects/p/quarantines"))
        .contains(ApiScope.QUARANTINE_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("DELETE", "/api/v1/quarantines/q"))
        .contains(ApiScope.QUARANTINE_WRITE);
    assertThat(ApiAccessPolicy.requiredScope("PUT", "/api/v1/scheduler")).contains(ApiScope.ADMIN);
    assertThat(ApiAccessPolicy.requiredScope("GET", "/api/v1/tokens")).contains(ApiScope.ADMIN);
    assertThat(ApiAccessPolicy.requiredScope("POST", "/api/v1/tokens")).contains(ApiScope.ADMIN);
    assertThat(ApiAccessPolicy.requiredScope("DELETE", "/api/v1/tokens/t"))
        .contains(ApiScope.ADMIN);
    // Not listed: closed to everything but admin, so a new endpoint can't ship open by accident.
    assertThat(ApiAccessPolicy.requiredScope("PATCH", "/api/v1/runs/r")).contains(ApiScope.ADMIN);
    assertThat(ApiAccessPolicy.requiredScope("DELETE", "/api/v1/runs/r")).contains(ApiScope.ADMIN);
  }

  @Test
  void adminGrantsEveryScopeAndNothingElseDoes() {
    for (ApiScope scope : ApiScope.values()) {
      assertThat(scope.grantedBy(Set.of("admin"))).isTrue();
    }
    assertThat(ApiScope.ADMIN.grantedBy(Set.of("runs:write", "policy:write"))).isFalse();
    assertThat(ApiScope.POLICY_WRITE.grantedBy(Set.of("runs:write", "quality:read"))).isFalse();
  }

  @Test
  void theUiTokenCannotManageTokensOrTheScheduler() {
    assertThat(EnvTokenSeeder.UI_SCOPES).doesNotContain("admin");
    assertThat(ApiScope.ADMIN.grantedBy(EnvTokenSeeder.UI_SCOPES)).isFalse();
    assertThat(EnvTokenSeeder.CI_SCOPES)
        .containsExactlyInAnyOrder("runs:write", "runs:read", "quality:read");
  }
}
