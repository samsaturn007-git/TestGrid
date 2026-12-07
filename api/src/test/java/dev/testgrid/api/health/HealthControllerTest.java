package dev.testgrid.api.health;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import dev.testgrid.api.support.PostgresTestcontainer;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@Import(PostgresTestcontainer.class)
class HealthControllerTest {

  @Autowired private MockMvc mvc;

  @Test
  void healthzReportsUp() throws Exception {
    mvc.perform(get("/healthz"))
        .andExpect(status().isOk())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
        .andExpect(jsonPath("$.status").value("UP"));
  }

  /**
   * PRD-10 D9 (N53): this context has no broker (only PostgreSQL), so readiness is 503 naming it,
   * within the 2 s check timeout, while liveness above stays UP.
   */
  @Test
  void readyzIs503AndNamesTheDependencyThatIsDown() throws Exception {
    mvc.perform(get("/readyz"))
        .andExpect(status().isServiceUnavailable())
        .andExpect(jsonPath("$.status").value("DOWN"))
        .andExpect(jsonPath("$.database").value("UP"))
        .andExpect(jsonPath("$.broker").value("DOWN"));
  }

  @Test
  void unknownPathIsNotFound() throws Exception {
    mvc.perform(get("/api/v1/no-such-route"))
        .andExpect(status().isNotFound())
        .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
        .andExpect(jsonPath("$.type").value("https://testgrid.local/problems/not-found"));
  }
}
