package dev.testgrid.api.auth;

import java.util.List;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * {@code testgrid.auth}: the tokens this deployment seeds from its environment (PRD-08 N33, PRD-12
 * FR-1) and the browser origins allowed to call the API (FR-2).
 *
 * <ul>
 *   <li>{@code ciToken} ({@code TESTGRID_CI_TOKEN}): the {@code ci} row, for the CLI in CI.
 *   <li>{@code uiToken} ({@code TESTGRID_UI_TOKEN}): the {@code ui} row, for the dashboard. It is
 *       put into the served HTML and the nginx config, so it is held to URL-safe characters.
 *   <li>{@code adminToken} ({@code TESTGRID_ADMIN_TOKEN}): the {@code admin} row, the bootstrap
 *       that can create personal tokens with {@code POST /tokens}.
 * </ul>
 *
 * Each is 32-256 visible ASCII characters or empty for none; only its sha256 is stored.
 */
@ConfigurationProperties("testgrid.auth")
public record AuthProperties(
    @DefaultValue("") String ciToken,
    @DefaultValue("") String uiToken,
    @DefaultValue("") String adminToken,
    @DefaultValue({"http://127.0.0.1:3000", "http://localhost:3000"}) List<String> webOrigins) {

  private static final String VISIBLE = "[\\x21-\\x7e]{32,256}";
  private static final String URL_SAFE = "[A-Za-z0-9._~-]{32,256}";

  public AuthProperties {
    check("TESTGRID_CI_TOKEN", ciToken, VISIBLE, "visible ASCII characters (no spaces)");
    check("TESTGRID_UI_TOKEN", uiToken, URL_SAFE, "characters from A-Z a-z 0-9 . _ ~ -");
    check("TESTGRID_ADMIN_TOKEN", adminToken, VISIBLE, "visible ASCII characters (no spaces)");
    for (String origin : webOrigins) {
      if (!origin.matches("https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?")) {
        throw new IllegalArgumentException(
            "TESTGRID_WEB_ORIGINS entries must be scheme://host[:port], got " + origin);
      }
    }
    webOrigins = List.copyOf(webOrigins);
  }

  private static void check(String name, String value, String pattern, String what) {
    if (!value.isEmpty() && !value.matches(pattern)) {
      throw new IllegalArgumentException(name + " must be 32-256 " + what);
    }
  }

  @Override
  public String toString() {
    return "AuthProperties[ciToken=%s, uiToken=%s, adminToken=%s, webOrigins=%s]"
        .formatted(set(ciToken), set(uiToken), set(adminToken), webOrigins);
  }

  private static String set(String token) {
    return token.isEmpty() ? "<unset>" : "<set>";
  }
}
