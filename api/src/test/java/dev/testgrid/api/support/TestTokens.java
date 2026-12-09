package dev.testgrid.api.support;

import dev.testgrid.api.common.Hashing;
import java.nio.charset.StandardCharsets;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * PRD-12 FR-1: the fake admin token the test contexts seed ({@code testgrid.auth.admin-token} in
 * {@code config/application.properties}). Every {@code /api/v1} call needs a token now; tests that
 * aren't about authentication send this one.
 */
public final class TestTokens {

  public static final String ADMIN = "test-only-admin-token-0123456789abcdef0123456789";
  public static final String BEARER_ADMIN = "Bearer " + ADMIN;

  private TestTokens() {}

  /** Puts the admin row back, for tests that run after one that cleared {@code api_tokens}. */
  public static void ensureAdmin(JdbcClient jdbc) {
    jdbc.sql(
            """
            INSERT INTO api_tokens (name, token_hash, scopes) VALUES ('admin', :h, '{admin}')
            ON CONFLICT (name) DO UPDATE SET token_hash = EXCLUDED.token_hash,
              scopes = EXCLUDED.scopes, revoked_at = NULL, expires_at = NULL
            """)
        .param("h", Hashing.sha256(ADMIN.getBytes(StandardCharsets.UTF_8)))
        .update();
  }
}
