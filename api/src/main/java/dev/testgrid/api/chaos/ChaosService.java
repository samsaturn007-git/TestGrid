package dev.testgrid.api.chaos;

import dev.testgrid.api.dispatch.OutboxPublisher;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.ProblemType;
import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-10 T1: the fault-injection hooks the chaos runner calls. Every call passes the gate first.
 */
@Service
public class ChaosService {

  private static final Logger log = LoggerFactory.getLogger(ChaosService.class);

  private final ChaosGate gate;
  private final ChaosRepository chaos;
  private final OutboxPublisher publisher;
  private final JsonMapper mapper;

  public ChaosService(
      ChaosGate gate, ChaosRepository chaos, OutboxPublisher publisher, JsonMapper mapper) {
    this.gate = gate;
    this.chaos = chaos;
    this.publisher = publisher;
    this.mapper = mapper;
  }

  @Transactional
  public ChaosApi.MarkerResponse mark(ChaosApi.MarkerRequest request) {
    gate.requireEnabled();
    if (!chaos.runExists(request.runId())) {
      throw new ApiProblemException(ProblemType.NOT_FOUND, "run " + request.runId() + " not found");
    }
    if (request.targetId() != null && !chaos.targetInRun(request.targetId(), request.runId())) {
      throw new ApiProblemException(
          ProblemType.NOT_FOUND,
          "target " + request.targetId() + " is not in run " + request.runId());
    }
    Map<String, Object> payload = new LinkedHashMap<>();
    payload.put("drill", request.drill());
    payload.put("fault", request.fault());
    payload.put("iteration", request.iteration());
    ChaosRepository.Inserted inserted =
        chaos.insertFaultEvent(
            request.runId(), request.targetId(), mapper.writeValueAsString(payload));
    log.warn(
        "fault injected drill={} fault={} iteration={} runId={} targetId={}",
        request.drill(),
        request.fault(),
        request.iteration(),
        request.runId(),
        request.targetId());
    return new ChaosApi.MarkerResponse(
        inserted.id(), request.runId(), inserted.occurredAt().toInstant());
  }

  public ChaosApi.RepublishResponse republish(ChaosApi.RepublishRequest request) {
    gate.requireEnabled();
    OutboxPublisher.Republished sent =
        publisher
            .republishLatest(request.targetId(), request.copies())
            .orElseThrow(() ->
                new ApiProblemException(
                    ProblemType.NOT_FOUND,
                    "target " + request.targetId() + " has no published dispatch message"));
    log.warn(
        "dispatch message republished targetId={} messageId={} copies={} confirmed={}",
        request.targetId(),
        sent.messageId(),
        request.copies(),
        sent.confirmed());
    return new ChaosApi.RepublishResponse(
        request.targetId(), sent.messageId(), sent.dispatchGeneration(), sent.confirmed());
  }
}
