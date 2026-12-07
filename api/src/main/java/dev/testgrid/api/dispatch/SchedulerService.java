package dev.testgrid.api.dispatch;

import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.common.Redactor;
import dev.testgrid.api.config.TestgridProperties;
import dev.testgrid.api.domain.SchedulerPolicy;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Reads and changes the scheduler policy and cap (PRD-11 FR-2). Changing them is local-profile only
 * until PRD-12 brings the admin scope (CONFLICT_REGISTER N54); every change is audited as {@code
 * local} with its reason. The dispatcher reads the row each tick, so a change applies to the next
 * tick, and a nudge makes that tick come at once.
 */
@Service
public class SchedulerService {

  static final String CHANGE_ACTION = "SCHEDULER_CHANGED";
  static final String OBJECT_TYPE = "scheduler_settings";

  /** {@code audit_events.object_id} for the single settings row, whose key is {@code true}. */
  static final UUID SETTINGS_ID = new UUID(0L, 0L);

  private static final int MAX_REASON = 500;
  private static final Logger log = LoggerFactory.getLogger(SchedulerService.class);

  private final SchedulerSettingsRepository settings;
  private final AuditRepository audit;
  private final DispatchSignal signal;
  private final TestgridProperties properties;

  public SchedulerService(
      SchedulerSettingsRepository settings,
      AuditRepository audit,
      DispatchSignal signal,
      TestgridProperties properties) {
    this.settings = settings;
    this.audit = audit;
    this.signal = signal;
    this.properties = properties;
  }

  @Transactional
  public SchedulerView get() {
    return SchedulerView.of(settings.stored());
  }

  /**
   * Sending what is already in force changes nothing: no new version, no audit row (as with a
   * failure override).
   */
  @Transactional
  public SchedulerView update(SchedulerUpdateRequest request) {
    if (!properties.isLocal()) {
      throw new ApiProblemException(
          ProblemType.FORBIDDEN,
          "the scheduler can only be changed with TESTGRID_PROFILE=local until PRD-12");
    }
    String reason = Redactor.redact(request.reason().strip());
    if (reason.isEmpty() || reason.length() > MAX_REASON) {
      throw invalid("reason", "must be 1 … " + MAX_REASON + " characters");
    }
    double weight = request.agingWeight();
    if (request.policy() == SchedulerPolicy.LPT_AGING && !(weight > 0)) {
      // Δ = P_MAX / w: with w = 0 nothing bounds how long a short target waits.
      throw invalid("agingWeight", "must be above 0 for LPT_AGING");
    }

    SchedulerSettingsRepository.Stored before = settings.lockForUpdate();
    SchedulerSettings from = before.settings();
    if (from.policy() == request.policy()
        && from.agingWeight() == weight
        && from.globalMaxSessions() == request.globalMaxSessions()) {
      return SchedulerView.of(before);
    }
    SchedulerSettingsRepository.Stored after =
        settings.update(request.policy(), weight, request.globalMaxSessions());

    Map<String, Object> metadata = new LinkedHashMap<>();
    metadata.put("from", snapshot(from));
    metadata.put("to", snapshot(after.settings()));
    metadata.put("fromVersion", before.version());
    metadata.put("toVersion", after.version());
    metadata.put("reason", reason);
    audit.record(AuditRepository.LOCAL_ACTOR, CHANGE_ACTION, OBJECT_TYPE, SETTINGS_ID, metadata);
    signal.dispatchAfterCommit();
    log.info(
        "scheduler changed policy {} -> {} agingWeight {} -> {} cap {} -> {}",
        from.policy(),
        request.policy(),
        from.agingWeight(),
        weight,
        from.globalMaxSessions(),
        request.globalMaxSessions());
    return SchedulerView.of(after);
  }

  private static Map<String, Object> snapshot(SchedulerSettings s) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("policy", s.policy().name());
    m.put("agingWeight", s.agingWeight());
    m.put("globalMaxSessions", s.globalMaxSessions());
    return m;
  }

  private static ApiProblemException invalid(String field, String message) {
    return new ApiProblemException(
        ProblemType.VALIDATION_FAILED,
        "Request validation failed",
        List.of(new FieldError(field, message)));
  }
}
