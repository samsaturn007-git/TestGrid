package dev.testgrid.api.chaos;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.ApiApplication;
import dev.testgrid.api.support.PostgresTestcontainer;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * PRD-10 AC-5 (CHAOS-004): the real application refuses to start when chaos or a fault point is
 * asked for anywhere but behind the gate. Each case is a fresh start with only that setting.
 */
@Testcontainers
class ChaosStartupTest {

  @Container
  static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer(PostgresTestcontainer.IMAGE);

  private static String[] args(String... extra) {
    List<String> args =
        new ArrayList<>(
            List.of(
                "--spring.main.web-application-type=none",
                "--spring.datasource.url=" + POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + POSTGRES.getUsername(),
                "--spring.datasource.password=" + POSTGRES.getPassword()));
    args.addAll(List.of(extra));
    return args.toArray(String[]::new);
  }

  private static void refused(String reason, String... settings) {
    assertThatThrownBy(() -> new SpringApplicationBuilder(ApiApplication.class).run(args(settings)))
        .rootCause()
        .hasMessageContaining(reason);
  }

  @Test
  void chaos004ChaosEnabledWithoutTheLocalProfile() {
    refused(
        "TESTGRID_CHAOS=enabled is refused unless TESTGRID_PROFILE=local",
        "--testgrid.chaos.mode=enabled");
    refused(
        "TESTGRID_CHAOS=enabled is refused unless TESTGRID_PROFILE=local",
        "--testgrid.chaos.mode=enabled",
        "--testgrid.profile=prod");
  }

  @Test
  void chaos004AFaultPointWithoutTheChaosGate() {
    // Before PRD-10 the local profile alone armed a fault point; now it needs the gate too.
    refused(
        "TG_FAULT is only honoured with TESTGRID_PROFILE=local and TESTGRID_CHAOS=enabled",
        "--testgrid.fault=after_publish_before_mark",
        "--testgrid.profile=local");
    refused(
        "TG_FAULT is only honoured with TESTGRID_PROFILE=local and TESTGRID_CHAOS=enabled",
        "--testgrid.fault=after_publish_before_mark");
  }

  @Test
  void aMistypedChaosSettingIsRefused() {
    refused(
        "TESTGRID_CHAOS must be empty or 'enabled'",
        "--testgrid.chaos.mode=on",
        "--testgrid.profile=local");
  }
}
