package dev.testgrid.api.dispatch;

import dev.testgrid.api.common.LogContext;
import dev.testgrid.api.common.Traceparent;
import dev.testgrid.api.common.Tracing;
import dev.testgrid.api.domain.EventType;
import dev.testgrid.api.domain.SchedulerPolicy;
import dev.testgrid.api.internal.AttemptRepository;
import io.opentelemetry.api.common.Attributes;
import io.opentelemetry.api.trace.SpanKind;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-04 FR-2 / ADR-004: the database decides the order, the broker only delivers. One tick holds
 * the dispatch advisory lock, computes {@code free = global_max_sessions − active −
 * dispatched_unclaimed}, and releases at most that many targets in the order the scheduling policy
 * picks (PRD-11 FR-2) from a window of the oldest waiting targets. Each release bumps {@code
 * dispatch_generation}, sets {@code dispatched_at} and writes {@code TARGET_DISPATCHED} to both
 * {@code outbox_events} and {@code run_events}, all in this one transaction, so a target is never
 * dispatched without a message to deliver (invariant I7) or counted twice against the cap.
 */
@Service
public class Dispatcher {

  private static final Logger log = LoggerFactory.getLogger(Dispatcher.class);

  public static final int MESSAGE_SCHEMA_VERSION = 1;

  private final DispatchRepository dispatch;
  private final SchedulerSettingsRepository settings;
  private final AttemptRepository events;
  private final DispatchSignal signal;
  private final JsonMapper mapper;
  private final Map<SchedulerPolicy, Scheduler> schedulers = new EnumMap<>(SchedulerPolicy.class);

  public Dispatcher(
      DispatchRepository dispatch,
      SchedulerSettingsRepository settings,
      AttemptRepository events,
      DispatchSignal signal,
      JsonMapper mapper,
      List<Scheduler> schedulers) {
    this.dispatch = dispatch;
    this.settings = settings;
    this.events = events;
    this.signal = signal;
    this.mapper = mapper;
    schedulers.forEach(s -> this.schedulers.put(s.policy(), s));
    for (SchedulerPolicy policy : SchedulerPolicy.values()) {
      if (!this.schedulers.containsKey(policy)) {
        throw new IllegalStateException("no scheduler for policy " + policy);
      }
    }
  }

  public record Dispatched(
      UUID targetId, UUID runId, UUID messageId, int dispatchGeneration, long outboxId) {}

  /** One tick. Returns what it released (empty when the cap is full or nothing is waiting). */
  @Transactional
  public List<Dispatched> dispatchOnce() {
    dispatch.lock();
    SchedulerSettings current = settings.current();
    DispatchRepository.Capacity capacity = dispatch.capacity();
    int free = current.globalMaxSessions() - capacity.used();
    if (free <= 0) {
      return List.of();
    }
    // PRD-11 FR-2: the policy orders a bounded window; the cap and the locks stay here.
    DispatchRepository.Window window = dispatch.window(Scheduler.WINDOW);
    Scheduler scheduler = schedulers.get(current.policy());
    List<DispatchRepository.Candidate> chosen =
        scheduler.select(window.candidates(), free, window.now()).stream().limit(free).toList();
    Set<UUID> locked =
        dispatch.lockDispatchable(
            chosen.stream().map(DispatchRepository.Candidate::targetId).toList());
    List<Dispatched> released = new ArrayList<>(locked.size());
    for (DispatchRepository.Candidate candidate : chosen) {
      // A target a claim, the reaper or a cancel holds right now waits for the next tick.
      if (locked.contains(candidate.targetId())) {
        released.add(release(candidate, current.policy()));
      }
    }
    if (!released.isEmpty()) {
      signal.publishAfterCommit();
      log.info(
          "dispatched {} target(s) cap={} active={} dispatchedUnclaimed={}",
          released.size(),
          current.globalMaxSessions(),
          capacity.active(),
          capacity.dispatchedUnclaimed());
    }
    return released;
  }

  private Dispatched release(DispatchRepository.Candidate candidate, SchedulerPolicy policy) {
    // PRD-12 FR-5: continue the trace of the request that created the run (runs.traceparent);
    // the outbox row stores this dispatch span's traceparent for the publisher.
    return Tracing.inSpan(
        "dispatch",
        SpanKind.INTERNAL,
        dispatch.runTraceparent(candidate.runId()),
        Attributes.builder()
            .put("testgrid.run_id", candidate.runId().toString())
            .put("testgrid.target_id", candidate.targetId().toString())
            .put("testgrid.engine", candidate.engine().wireName())
            .put("testgrid.scheduler.policy", policy.name())
            .put("testgrid.predicted_ms", candidate.predictedMs())
            .build(),
        traceparent -> release(candidate, policy, traceparent));
  }

  private Dispatched release(
      DispatchRepository.Candidate candidate, SchedulerPolicy policy, String traceparent) {
    int generation = dispatch.markDispatched(candidate.targetId());
    UUID messageId = UUID.randomUUID();

    // Contracts §9 message body, stored as the outbox payload and published unchanged.
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("messageId", messageId.toString());
    body.put("targetId", candidate.targetId().toString());
    body.put("dispatchGeneration", generation);
    body.put("schemaVersion", MESSAGE_SCHEMA_VERSION);
    long outboxId =
        dispatch.insertOutbox(candidate.targetId(), mapper.writeValueAsString(body), traceparent);

    Map<String, Object> event = new LinkedHashMap<>();
    event.put("messageId", messageId.toString());
    event.put("dispatchGeneration", generation);
    event.put("engine", candidate.engine().wireName());
    // PRD-11 FR-2: the policy in force and the prediction it ordered by.
    event.put("policy", policy.name());
    event.put("predictedMs", candidate.predictedMs());
    events.insertEvent(
        candidate.runId(),
        candidate.targetId(),
        null,
        EventType.TARGET_DISPATCHED,
        mapper.writeValueAsString(event));

    try (var ctx =
        LogContext.open()
            .put("runId", candidate.runId())
            .put("targetId", candidate.targetId())
            .put("traceId", Traceparent.traceId(traceparent))) {
      log.info(
          "dispatched target engine={} dispatchGeneration={} messageId={} outboxId={}",
          candidate.engine().wireName(),
          generation,
          messageId,
          outboxId);
    }
    return new Dispatched(candidate.targetId(), candidate.runId(), messageId, generation, outboxId);
  }
}
