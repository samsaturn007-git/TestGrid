package dev.testgrid.api.chaos;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import java.time.Instant;
import java.util.UUID;

/** Bodies of the chaos hooks (PRD-10 T1, contracts §7). Internal port only, chaos only. */
public final class ChaosApi {

  /** A drill's id and name, as the catalogue spells it: {@code d07-zombie-worker}. */
  static final String DRILL = "^d(0[1-9]|10)-[a-z0-9]+(-[a-z0-9]+)*$";

  /** What was injected, in the runner's words: {@code sigkill}, {@code restart-rabbitmq}. */
  static final String FAULT = "^[a-z0-9]+([_-][a-z0-9]+)*$";

  private ChaosApi() {}

  /**
   * N48: one injected fault, marked on the run's event log as {@code FAULT_INJECTED}. {@code
   * targetId} is optional (a broker restart hits the whole run) and must belong to the run.
   */
  public record MarkerRequest(
      @NotNull UUID runId,
      UUID targetId,
      @NotNull @Pattern(regexp = DRILL) String drill,
      @NotNull @Pattern(regexp = FAULT) String fault,
      @NotNull @Min(1) @Max(1000) Integer iteration) {}

  public record MarkerResponse(long eventId, UUID runId, Instant occurredAt) {}

  /** D3: send the target's latest dispatch message again, unchanged, {@code copies} times. */
  public record RepublishRequest(@NotNull UUID targetId, @NotNull @Min(1) @Max(5) Integer copies) {}

  public record RepublishResponse(
      UUID targetId, String messageId, int dispatchGeneration, int confirmed) {}
}
