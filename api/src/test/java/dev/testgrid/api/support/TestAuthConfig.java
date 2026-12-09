package dev.testgrid.api.support;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import org.springframework.beans.factory.InitializingBean;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;

/**
 * Test-only (found by component scan from the test classpath): MockMvc requests carry the admin
 * token unless a test sets its own {@code Authorization}, and each context starts with the admin
 * row present. Authentication itself is tested over real HTTP (ApiTokenApiTest, SecurityApiTest).
 */
@Configuration(proxyBeanMethods = false)
public class TestAuthConfig {

  @Bean
  MockMvcBuilderCustomizer adminTokenByDefault() {
    return builder ->
        builder.defaultRequest(get("/").header("Authorization", TestTokens.BEARER_ADMIN));
  }

  @Bean
  InitializingBean adminTokenRow(JdbcClient jdbc) {
    return () -> TestTokens.ensureAdmin(jdbc);
  }
}
