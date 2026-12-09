package dev.testgrid.api.run;

import dev.testgrid.api.cloud.CloudAvailability;
import dev.testgrid.api.config.TestgridProperties;
import dev.testgrid.api.dispatch.DispatchSignal;
import dev.testgrid.api.dispatch.SchedulerSettingsRepository;
import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.domain.EventType;
import dev.testgrid.api.domain.Executor;
import dev.testgrid.api.domain.ShardingMode;
import dev.testgrid.api.domain.Trigger;
import dev.testgrid.api.duration.TargetPrediction;
import dev.testgrid.api.manifest.CapabilityProfiles;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import dev.testgrid.api.project.CallerScope;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.json.JsonMapper;

/** PRD-02 FR-4: checks a create-run request against the manifest and writes it in one go. */
@Service
public class RunCreationService {

  private final RunRepository runs;
  private final TestgridProperties properties;
  private final JsonMapper mapper;
  private final CallerScope scope;
  private final SchedulerSettingsRepository settings;
  private final DispatchSignal signal;
  private final CapabilityProfiles profiles;
  private final CloudAvailability cloud;
  private final TargetPrediction predictions;

  public RunCreationService(
      RunRepository runs,
      TestgridProperties properties,
      JsonMapper mapper,
      CallerScope scope,
      SchedulerSettingsRepository settings,
      DispatchSignal signal,
      CapabilityProfiles profiles,
      CloudAvailability cloud,
      TargetPrediction predictions) {
    this.runs = runs;
    this.properties = properties;
    this.mapper = mapper;
    this.scope = scope;
    this.settings = settings;
    this.signal = signal;
    this.profiles = profiles;
    this.cloud = cloud;
    this.predictions = predictions;
  }

  /** PRD-11 FR-3: shards per engine. */
  static final int MAX_SHARDS = 4;

  /** {@code replay} is true when the key was already used with the same request. */
  public record Result(RunResponse run, boolean replay) {}

  /**
   * The run, its targets and the {@code RUN_CREATED} event commit together or not at all, so a
   * rejected or failed request leaves nothing behind (AC-3). A known idempotency key is answered
   * before the manifest checks, so a retry still replays after the suite has changed.
   */
  @Transactional
  public Result create(UUID projectId, CreateRunRequest request) {
    // A project outside the caller's scope looks exactly like one that doesn't exist.
    if (!scope.canSee(projectId) || !runs.projectExists(projectId)) {
      throw new ApiProblemException(ProblemType.NOT_FOUND, "project " + projectId + " not found");
    }
    checkShape(request);
    byte[] requestHash = RunRequestHash.of(request, mapper);

    var existing = runs.findByIdempotencyKey(projectId, request.idempotencyKey());
    if (existing.isPresent()) {
      return replayOrConflict(projectId, request, existing.get(), requestHash);
    }
    checkCloudAvailable(request);

    RunRepository.CurrentSuite suite =
        runs.findCurrentSuite(projectId, request.suiteKey())
            .filter(RunRepository.CurrentSuite::enabled)
            .orElseThrow(() ->
                new ApiProblemException(
                    ProblemType.UNKNOWN_SUITE,
                    "suite " + request.suiteKey() + " is not an enabled suite in the manifest",
                    List.of(new FieldError("suiteKey", "unknown suite"))));
    checkEngines(request, suite);
    checkFixture(request, suite);
    CreateRunRequest.Sharding sharding = request.shardingOrDefault();
    // One read of the cases and their history per engine, for the predictions and the shard plan.
    Map<Engine, TargetPrediction.SuiteDurations> durations = new EnumMap<>(Engine.class);
    for (CreateRunRequest.Target target : request.targets()) {
      durations.computeIfAbsent(
          engineOf(target), e -> predictions.inputs(suite.id(), suite.revision(), e));
    }
    int caseCount = durations.values().iterator().next().cases().size();
    if (sharding.shards() > caseCount) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "the request has invalid fields",
          List.of(
              new FieldError(
                  "sharding.shards",
                  "suite " + request.suiteKey() + " has only " + caseCount + " case(s)")));
    }

    var inserted =
        runs.insertRunIfAbsent(
            new RunRepository.NewRun(
                projectId,
                suite.id(),
                request.trigger(),
                request.fixture(),
                request.source(),
                request.idempotencyKey(),
                requestHash,
                request.shardingOrDefault(),
                null));
    if (inserted.isEmpty()) {
      // A concurrent request with the same key committed first; our INSERT waited for it.
      RunRepository.ExistingRun winner =
          runs.findByIdempotencyKey(projectId, request.idempotencyKey()).orElseThrow();
      return replayOrConflict(projectId, request, winner, requestHash);
    }
    UUID runId = inserted.get();

    // Each target keeps the retry budget it was created with, even if the setting changes later.
    int maxAttempts = settings.current().maxAttempts();
    List<String> targetKeys = new ArrayList<>();
    for (CreateRunRequest.Target target : request.targets()) {
      Engine engine = engineOf(target);
      TargetPrediction.SuiteDurations suiteDurations = durations.get(engine);
      // PRD-11 FR-3: NONE is one target that runs every case; otherwise one per shard, each with
      // the cases the plan gives it.
      List<List<String>> plan =
          sharding.mode() == ShardingMode.NONE
              ? null
              : ShardPlanner.plan(sharding.mode(), suiteDurations.perCase(), sharding.shards());
      for (int shard = 0; shard < sharding.shards(); shard++) {
        String key = targetKey(target, shard);
        UUID targetId =
            runs.insertTarget(
                runId,
                new RunRepository.NewTarget(
                    key,
                    target.executor(),
                    engine,
                    target.profileKey(),
                    shard,
                    sharding.shards(),
                    maxAttempts,
                    plan == null
                        ? suiteDurations.forAll()
                        : suiteDurations.forCases(plan.get(shard))));
        if (plan != null) {
          runs.insertAssignments(targetId, plan.get(shard));
        }
        targetKeys.add(key);
      }
    }

    Map<String, Object> payload = new LinkedHashMap<>();
    payload.put("suiteKey", request.suiteKey());
    payload.put("suiteRevision", suite.revision());
    payload.put("trigger", request.trigger().name());
    payload.put("targetKeys", targetKeys);
    runs.insertRunEvent(runId, EventType.RUN_CREATED, mapper.writeValueAsString(payload));
    // Nothing is published here (ADR-004); the dispatcher picks the targets up after commit.
    signal.dispatchAfterCommit();

    return new Result(runs.findRun(projectId, runId).orElseThrow(), false);
  }

  private Result replayOrConflict(
      UUID projectId,
      CreateRunRequest request,
      RunRepository.ExistingRun existing,
      byte[] requestHash) {
    if (!MessageDigest.isEqual(existing.requestHash(), requestHash)) {
      throw new ApiProblemException(
          ProblemType.IDEMPOTENCY_CONFLICT,
          "idempotency key "
              + request.idempotencyKey()
              + " was already used for run "
              + existing.id()
              + " with a different request",
          List.of(new FieldError("idempotencyKey", "already used with a different request")));
    }
    return new Result(runs.findRun(projectId, existing.id()).orElseThrow(), true);
  }

  /**
   * {@code local:<engine>:<shard>} or {@code browserstack:<profileKey>:0} (CONFLICT_REGISTER N39,
   * PRD-11 FR-3).
   */
  static String targetKey(CreateRunRequest.Target target, int shardIndex) {
    String which =
        target.executor() == Executor.LOCAL ? target.engine().wireName() : target.profileKey();
    return target.executor().name().toLowerCase(Locale.ROOT) + ":" + which + ":" + shardIndex;
  }

  /** A cloud target's engine is the one its profile drives (ADR-006); it is never a label. */
  private Engine engineOf(CreateRunRequest.Target target) {
    return target.executor() == Executor.LOCAL
        ? target.engine()
        : Engine.fromWireName(profiles.find(target.profileKey()).orElseThrow().engine());
  }

  /**
   * PRD-09 AC-1 (CONFLICT_REGISTER N41): a cloud target on a deployment that can't run it is 422
   * {@code executor-unavailable}, with the reason. Checked after the idempotency key, like the
   * manifest checks, so a retry of an accepted request still replays.
   */
  private void checkCloudAvailable(CreateRunRequest request) {
    if (request.targets().stream().noneMatch(t -> t.executor() == Executor.BROWSERSTACK)) {
      return;
    }
    CloudAvailability.Availability browserstack = cloud.browserstack();
    if (!browserstack.available()) {
      throw new ApiProblemException(ProblemType.EXECUTOR_UNAVAILABLE, browserstack.reason());
    }
    // FR-4 budget guard, per run; the daily cap is counted at claim time (CONFLICT_REGISTER N45).
    long cloudTargets =
        request.targets().stream().filter(t -> t.executor() == Executor.BROWSERSTACK).count();
    int perRun = cloud.settings().maxSessionsPerRun();
    if (cloudTargets > perRun) {
      throw new ApiProblemException(
          ProblemType.EXECUTOR_UNAVAILABLE,
          "this run asks for "
              + cloudTargets
              + " BrowserStack sessions; the per-run budget is "
              + perRun
              + " (BROWSERSTACK_MAX_SESSIONS_PER_RUN)");
    }
  }

  private void checkShape(CreateRunRequest request) {
    List<FieldError> errors = new ArrayList<>();
    if (request.trigger() == Trigger.RERUN) {
      errors.add(new FieldError("trigger", "RERUN is set by POST /runs/{runId}/rerun (PRD-05)"));
    }
    Set<String> seen = new HashSet<>();
    for (int i = 0; i < request.targets().size(); i++) {
      CreateRunRequest.Target target = request.targets().get(i);
      String at = "targets[" + i + "]";
      int before = errors.size();
      if (target.executor() == Executor.LOCAL) {
        if (target.engine() == null) {
          errors.add(new FieldError(at + ".engine", "is required for a LOCAL target"));
        }
        if (target.profileKey() != null) {
          errors.add(new FieldError(at + ".profileKey", "applies only to a BROWSERSTACK target"));
        }
      } else {
        if (target.profileKey() == null) {
          errors.add(new FieldError(at + ".profileKey", "is required for a BROWSERSTACK target"));
        } else if (profiles.find(target.profileKey()).isEmpty()) {
          errors.add(
              new FieldError(at + ".profileKey", "is not a capability profile in the manifest"));
        }
        if (target.engine() != null) {
          errors.add(
              new FieldError(
                  at + ".engine",
                  "comes from the profile for a BROWSERSTACK target; leave it out"));
        }
      }
      // A target with its own field errors has no key to compare; the others still do.
      if (errors.size() == before && !seen.add(targetKey(target, 0))) {
        errors.add(new FieldError("targets[" + i + "]", "duplicate target"));
      }
    }
    // PRD-11 FR-3: 1 … 4 shards per engine; NONE means exactly one.
    CreateRunRequest.Sharding sharding = request.shardingOrDefault();
    if (sharding.mode() == ShardingMode.NONE && sharding.shards() != 1) {
      errors.add(new FieldError("sharding.shards", "must be 1 when mode is NONE"));
    } else if (sharding.shards() > MAX_SHARDS) {
      errors.add(new FieldError("sharding.shards", "must be 1 … " + MAX_SHARDS));
    }
    // A BrowserStack target is one paid session: it is never split (PRD-09 budget, N45).
    if (sharding.mode() != ShardingMode.NONE
        && request.targets().stream().anyMatch(t -> t.executor() == Executor.BROWSERSTACK)) {
      errors.add(new FieldError("sharding.mode", "applies only to LOCAL targets"));
    }
    if (!errors.isEmpty()) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED, "the request has invalid fields", errors);
    }
  }

  private static void checkEngines(CreateRunRequest request, RunRepository.CurrentSuite suite) {
    List<FieldError> errors = new ArrayList<>();
    for (int i = 0; i < request.targets().size(); i++) {
      // A cloud target's engine comes from its profile, not from the suite's local engines.
      if (request.targets().get(i).executor() != Executor.LOCAL) {
        continue;
      }
      var engine = request.targets().get(i).engine();
      if (!suite.engines().contains(engine)) {
        errors.add(
            new FieldError(
                "targets[" + i + "].engine",
                engine.wireName() + " is not in allowedEngines for " + request.suiteKey()));
      }
    }
    if (!errors.isEmpty()) {
      throw new ApiProblemException(
          ProblemType.ENGINE_NOT_ALLOWED,
          "suite " + request.suiteKey() + " does not allow every requested engine",
          errors);
    }
  }

  private void checkFixture(CreateRunRequest request, RunRepository.CurrentSuite suite) {
    CreateRunRequest.Fixture fixture = request.fixture();
    if (fixture == null) {
      return;
    }
    if (!properties.isLocal()) {
      throw new ApiProblemException(
          ProblemType.FIXTURE_NOT_ALLOWED,
          "fixture modes are only accepted when TESTGRID_PROFILE=local",
          List.of(new FieldError("fixture", "not allowed outside the local profile")));
    }
    if (!suite.modes().contains(fixture.mode())) {
      throw new ApiProblemException(
          ProblemType.FIXTURE_NOT_ALLOWED,
          "suite " + request.suiteKey() + " does not declare fixture mode " + fixture.mode(),
          List.of(new FieldError("fixture.mode", "not in fixtureModes for this suite")));
    }
  }
}
