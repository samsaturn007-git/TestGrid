package dev.testgrid.api.manifest;

import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionTemplate;

@Configuration(proxyBeanMethods = false)
class ManifestConfig {

  @Bean
  ManifestLoader manifestLoader() {
    return new ManifestLoader();
  }

  /** Read once at startup, like the suites; a change to the manifest needs a restart. */
  @Bean
  CapabilityProfiles capabilityProfiles(ManifestLoader loader, ManifestProperties properties) {
    return new CapabilityProfiles(() ->
        properties.rootPath() == null ? List.of() : loader.loadProfiles(properties.rootPath()));
  }

  @Bean
  ManifestSeeder manifestSeeder(
      ManifestLoader loader,
      ManifestProperties properties,
      JdbcClient jdbc,
      TransactionTemplate tx) {
    return new ManifestSeeder(loader, properties, jdbc, tx);
  }
}
