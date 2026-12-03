package dev.testgrid.api.chaos;

import jakarta.validation.Valid;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * PRD-10 T1 (contracts §7): the chaos runner's hooks, on the internal port behind the service
 * token, and {@code 404} unless chaos is enabled (CONFLICT_REGISTER N46). Not in the public spec.
 */
@RestController
@RequestMapping(
    path = "/internal/v1/chaos",
    produces = MediaType.APPLICATION_JSON_VALUE,
    consumes = MediaType.APPLICATION_JSON_VALUE)
public class ChaosController {

  private final ChaosService chaos;

  public ChaosController(ChaosService chaos) {
    this.chaos = chaos;
  }

  /** N48: marks an injected fault on the run's event log. */
  @PostMapping("/markers")
  public ResponseEntity<ChaosApi.MarkerResponse> mark(
      @Valid @RequestBody ChaosApi.MarkerRequest request) {
    return ResponseEntity.status(201).body(chaos.mark(request));
  }

  /** D3: re-sends a target's latest dispatch message, unchanged, as a duplicate delivery. */
  @PostMapping("/republish")
  public ChaosApi.RepublishResponse republish(
      @Valid @RequestBody ChaosApi.RepublishRequest request) {
    return chaos.republish(request);
  }
}
