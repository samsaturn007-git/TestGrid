package dev.testgrid.api.health;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.testgrid.api.artifact.ArtifactStore;
import dev.testgrid.api.artifact.LocalFsArtifactStore;
import dev.testgrid.api.support.PostgresTestcontainer;
import dev.testgrid.api.support.RabbitTestcontainer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

/** PRD-10 D9 (N53): ready when the database and the broker answer; PRD-12 FR-6 adds the store. */
@SpringBootTest
@AutoConfigureMockMvc
@Import({PostgresTestcontainer.class, RabbitTestcontainer.class})
class ReadinessTest {

  @Autowired private MockMvc mvc;

  @Test
  void readyWhenTheDatabaseAndTheBrokerAnswer() throws Exception {
    mvc.perform(get("/readyz"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("UP"))
        .andExpect(jsonPath("$.database").value("UP"))
        .andExpect(jsonPath("$.broker").value("UP"))
        .andExpect(jsonPath("$.artifactStore").value("UP"));
  }

  @Autowired private ArtifactStore store;

  @Test
  void prd12NotReadyWhenTheArtifactStoreIsNotWritable() throws Exception {
    Path root = ((LocalFsArtifactStore) store).root();
    Set<PosixFilePermission> before = Files.getPosixFilePermissions(root);
    Files.setPosixFilePermissions(root, PosixFilePermissions.fromString("r-x------"));
    try {
      mvc.perform(get("/readyz"))
          .andExpect(status().isServiceUnavailable())
          .andExpect(jsonPath("$.status").value("DOWN"))
          .andExpect(jsonPath("$.database").value("UP"))
          .andExpect(jsonPath("$.artifactStore").value("DOWN"));
    } finally {
      Files.setPosixFilePermissions(root, before);
    }
    mvc.perform(get("/readyz")).andExpect(status().isOk());
  }
}
