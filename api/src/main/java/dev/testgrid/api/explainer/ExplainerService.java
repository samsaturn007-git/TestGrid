package dev.testgrid.api.explainer;

import dev.testgrid.api.artifact.ArtifactKind;
import dev.testgrid.api.artifact.ArtifactRepository;
import dev.testgrid.api.artifact.ArtifactState;
import dev.testgrid.api.artifact.ArtifactStore;
import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.auth.ApiPrincipal;
import dev.testgrid.api.common.Redactor;
import dev.testgrid.api.explainer.Explainer.Result;
import dev.testgrid.api.explainer.ExplainerRepository.NewExplanation;
import dev.testgrid.api.explainer.ExplainerRepository.Row;
import dev.testgrid.api.explainer.ExplainerRepository.Settings;
import dev.testgrid.api.explainer.ExplainerRepository.Usage;
import dev.testgrid.api.explainer.ExplainerRepository.Votes;
import dev.testgrid.api.explainer.ExplanationValidator.Verdict;
import dev.testgrid.api.failure.FailureGroupService;
import dev.testgrid.api.failure.FailureGroupView;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import dev.testgrid.api.project.CallerScope;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-15: asks the explainer about a failure group and keeps its answer beside the group, never in
 * it. The only rows this writes are its own (an explanation, today's usage, a vote, the settings
 * and their audit row); the group's category, the run and the gate are read-only here (AI-001).
 *
 * <p>Order of a request: consent and availability (409), the group (404), the evidence (redacted,
 * bounded), the daily caps reserved atomically (429), then the provider call with no transaction or
 * lock held, then one transaction that settles the cost and stores the answer.
 */
@Service
public class ExplainerService {

  static final int LIST_LIMIT = 20;
  static final String SETTINGS_OBJECT = "explainer_settings";
  static final String SETTINGS_ACTION = "EXPLAINER_SETTINGS_CHANGED";
  static final int MAX_REASON = 500;

  private static final Logger log = LoggerFactory.getLogger(ExplainerService.class);
  private static final JsonMapper READ = JsonMapper.builder().build();

  private final ExplainerProperties props;
  private final ExplainerAvailability availability;
  private final ExplainerRepository repo;
  private final FailureGroupService groups;
  private final ArtifactRepository artifacts;
  private final ArtifactStore store;
  private final CallerScope scope;
  private final AuditRepository audit;
  private final TransactionTemplate tx;

  ExplainerService(
      ExplainerProperties props,
      ExplainerAvailability availability,
      ExplainerRepository repo,
      FailureGroupService groups,
      ArtifactRepository artifacts,
      ArtifactStore store,
      CallerScope scope,
      AuditRepository audit,
      TransactionTemplate tx) {
    this.props = props;
    this.availability = availability;
    this.repo = repo;
    this.groups = groups;
    this.artifacts = artifacts;
    this.store = store;
    this.scope = scope;
    this.audit = audit;
    this.tx = tx;
  }

  /** {@code 429 rate-limited}: a daily cap is reached; the controller sets Retry-After. */
  static final class CapReached extends ApiProblemException {
    final long retryAfterSeconds;

    CapReached(String detail, long retryAfterSeconds) {
      super(ProblemType.RATE_LIMITED, detail);
      this.retryAfterSeconds = retryAfterSeconds;
    }
  }

  // ---- settings (FR-1) ------------------------------------------------------------------------

  public ExplainerSettingsView settings(UUID projectId) {
    requireVisible(projectId);
    return settingsView(projectId, repo.settings(projectId, false));
  }

  /**
   * Turns the explainer on or off for a project, with a reason, audited in the same transaction.
   * Setting the value it already has changes nothing and writes no audit row.
   */
  public ExplainerSettingsView update(UUID projectId, ExplainerSettingsRequest request) {
    requireVisible(projectId);
    String reason = Redactor.redact(request.reason().strip());
    if (reason.isEmpty() || reason.length() > MAX_REASON) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "Request validation failed",
          List.of(new FieldError("reason", "must be 1 … " + MAX_REASON + " characters")));
    }
    boolean enabled = request.enabled();
    Settings after =
        tx.execute(status -> {
          repo.lockSettings(projectId);
          Settings before = repo.settings(projectId, true);
          if (before.enabled() == enabled) {
            return before;
          }
          repo.saveSettings(projectId, enabled, ApiPrincipal.actor());
          Map<String, Object> metadata = new LinkedHashMap<>();
          metadata.put("from", before.enabled());
          metadata.put("to", enabled);
          metadata.put("reason", reason);
          metadata.put(
              "provider",
              availability.available() ? availability.explainer().provider().name() : null);
          audit.record(ApiPrincipal.actor(), SETTINGS_ACTION, SETTINGS_OBJECT, projectId, metadata);
          log.info("explainer {} for project {}", enabled ? "enabled" : "disabled", projectId);
          return repo.settings(projectId, false);
        });
    return settingsView(projectId, after);
  }

  private ExplainerSettingsView settingsView(UUID projectId, Settings s) {
    Usage usage = repo.usageToday(projectId);
    Explainer e = availability.explainer();
    return new ExplainerSettingsView(
        projectId,
        s.enabled(),
        availability.available(),
        e == null ? null : e.provider(),
        e == null ? null : e.model(),
        availability.reason(),
        props.maxEvidenceBytes(),
        props.dailyRequestCap(),
        props.dailyCostCapUsd(),
        usage.requests(),
        usd(usage.costMicroUsd()),
        s.version(),
        s.updatedBy(),
        s.updatedAt());
  }

  // ---- explanations (FR-2 … FR-5) ---------------------------------------------------------------

  public FailureExplanationView explain(UUID groupId) {
    UUID project = scope.projectId();
    if (!availability.available()) {
      throw new ApiProblemException(ProblemType.EXPLAINER_DISABLED, availability.reason());
    }
    if (!repo.settings(project, false).enabled()) {
      throw new ApiProblemException(
          ProblemType.EXPLAINER_DISABLED,
          "the explainer is off for this project; an admin can enable it in its explainer"
              + " settings");
    }
    FailureGroupView group = groups.get(groupId);
    EvidencePack.Packed packed =
        EvidencePack.build(group, logTails(group), props.maxEvidenceBytes());
    Explainer explainer = availability.explainer();

    long reserve = reservation(explainer, packed);
    LocalDate day =
        tx.execute(status ->
                repo.reserve(
                    project, props.dailyRequestCap(), props.dailyCostCapMicroUsd(), reserve))
            .orElseThrow(() -> {
              Usage usage = repo.usageToday(project);
              return new CapReached(
                  "the explainer's daily cap for this project is reached ("
                      + usage.requests()
                      + " of "
                      + props.dailyRequestCap()
                      + " requests, estimated $"
                      + usd(usage.costMicroUsd()).toPlainString()
                      + " of $"
                      + props.dailyCostCapUsd().toPlainString()
                      + ")",
                  usage.secondsToNextDay());
            });

    long started = System.nanoTime();
    Result result;
    try {
      result = explainer.explain(packed.evidence(), packed.json());
    } catch (RuntimeException e) {
      log.warn("explainer {} failed ({})", explainer.provider(), e.getClass().getSimpleName());
      result = new Result.Failed("the explainer failed", 0, 0);
    }
    long latencyMs = (System.nanoTime() - started) / 1_000_000;

    ExplanationOutcome outcome;
    String reason;
    ExplanationValidator.Accepted accepted = null;
    long in;
    long out;
    switch (result) {
      case Result.Replied r -> {
        in = r.inputTokens();
        out = r.outputTokens();
        Verdict verdict = ExplanationValidator.check(r.text(), packed.evidence().sourceIds());
        if (verdict instanceof Verdict.Ok ok) {
          outcome = ExplanationOutcome.ACCEPTED;
          reason = null;
          accepted = ok.explanation();
        } else {
          outcome = ExplanationOutcome.DISCARDED;
          reason = ((Verdict.Discarded) verdict).reason();
        }
      }
      case Result.Failed f -> {
        in = f.inputTokens();
        out = f.outputTokens();
        outcome = ExplanationOutcome.FAILED;
        reason = f.reason();
      }
    }
    long cost = explainer.provider() == ExplainerProvider.MOCK ? 0 : props.costMicroUsd(in, out);
    boolean measured = explainer.provider() != ExplainerProvider.MOCK;
    NewExplanation row =
        new NewExplanation(
            project,
            group.id(),
            explainer.provider(),
            explainer.model(),
            packed.evidence().promptVersion(),
            outcome,
            reason,
            packed.json(),
            packed.bytes(),
            packed.sha256(),
            accepted,
            measured ? in : null,
            measured ? out : null,
            cost,
            latencyMs,
            ApiPrincipal.actor());
    UUID id =
        tx.execute(status -> {
          repo.settle(project, day, reserve, cost);
          return repo.insert(row);
        });
    log.info(
        "explanation {} for failure group {}: {} ({} ms, {} evidence bytes)",
        id,
        group.fingerprint(),
        outcome,
        latencyMs,
        packed.bytes());
    return view(repo.find(project, id).orElseThrow());
  }

  public ExplanationList list(UUID groupId) {
    UUID project = scope.projectId();
    groups.get(groupId); // 404 for a group outside the caller's scope
    List<Row> rows = repo.forGroup(project, groupId, LIST_LIMIT);
    Map<UUID, Votes> votes = repo.votes(rows.stream().map(Row::id).toList(), ApiPrincipal.actor());
    return new ExplanationList(
        rows.stream().map(r -> view(r, votes.getOrDefault(r.id(), Votes.NONE))).toList());
  }

  public FailureExplanationView feedback(UUID explanationId, FeedbackRequest request) {
    UUID project = scope.projectId();
    Row row =
        repo.find(project, explanationId)
            .orElseThrow(() ->
                new ApiProblemException(
                    ProblemType.NOT_FOUND, "explanation " + explanationId + " not found"));
    if (row.outcome() != ExplanationOutcome.ACCEPTED) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "Request validation failed",
          List.of(new FieldError("helpful", "only an ACCEPTED explanation takes feedback")));
    }
    repo.vote(explanationId, ApiPrincipal.actor(), request.helpful());
    return view(row);
  }

  // ---- helpers
  // ------------------------------------------------------------------------------------

  /**
   * The worst case this request can cost, reserved before the call: every byte of the prompt as a
   * token (a token is at least one byte of this text), the full output allowance, and twice that
   * when a refusal fallback may run the request again on another model.
   */
  private long reservation(Explainer explainer, EvidencePack.Packed packed) {
    if (explainer.provider() == ExplainerProvider.MOCK) {
      return 0;
    }
    long promptBytes =
        ExplainerPrompt.SYSTEM.getBytes(StandardCharsets.UTF_8).length
            + ExplainerPrompt.user(packed.json()).getBytes(StandardCharsets.UTF_8).length;
    long once = props.costMicroUsd(promptBytes, props.maxOutputTokens());
    return props.fallbacks() ? 2 * once : once;
  }

  /** The tails of the logs the pack may cite; an unreadable or expired log is just left out. */
  private Map<UUID, LogTail> logTails(FailureGroupView group) {
    Map<UUID, LogTail> out = new HashMap<>();
    for (UUID id : EvidencePack.logArtifactIds(group)) {
      artifacts
          .find(id)
          .filter(f -> f.projectId().equals(scope.projectId()) && !f.pastExpiry())
          .filter(f -> f.artifact().view().kind() == ArtifactKind.LOG)
          .filter(f -> f.artifact().view().state() == ArtifactState.AVAILABLE)
          .ifPresent(f -> {
            try (InputStream in = store.open(f.artifact().storageKey())) {
              byte[] bytes = in.readNBytes((int) ArtifactKind.LOG.maxBytes());
              out.put(id, LogTail.of(id, bytes));
            } catch (IOException | RuntimeException e) {
              log.info("log {} left out of the evidence ({})", id, e.getClass().getSimpleName());
            }
          });
    }
    return out;
  }

  private void requireVisible(UUID projectId) {
    if (!scope.canSee(projectId)) {
      throw new ApiProblemException(ProblemType.NOT_FOUND, "project " + projectId + " not found");
    }
  }

  private FailureExplanationView view(Row row) {
    Votes votes =
        repo.votes(List.of(row.id()), ApiPrincipal.actor()).getOrDefault(row.id(), Votes.NONE);
    return view(row, votes);
  }

  private static FailureExplanationView view(Row row, Votes votes) {
    Evidence evidence = READ.readValue(row.evidenceJson(), Evidence.class);
    Map<String, ExplanationSource> byId = new LinkedHashMap<>();
    evidence.sources().forEach(s -> byId.put(s.id(), s));
    List<ExplanationSource> cited =
        row.citations() == null
            ? List.of()
            : row.citations().stream().map(byId::get).filter(s -> s != null).toList();
    return new FailureExplanationView(
        row.id(),
        row.groupId(),
        FailureExplanationView.NOTICE,
        row.provider(),
        row.model(),
        row.promptVersion(),
        row.outcome(),
        row.outcomeReason(),
        row.summary(),
        row.suspectedCategory(),
        row.confidence(),
        row.uncertainty(),
        cited,
        new FailureExplanationView.SentEvidence(
            row.evidenceBytes(), row.evidenceSha256(), evidence.sources()),
        new FailureExplanationView.Usage(
            row.inputTokens(), row.outputTokens(), usd(row.costMicroUsd()), row.latencyMs()),
        new FailureExplanationView.Feedback(votes.helpful(), votes.unhelpful(), votes.mine()),
        row.requestedBy(),
        row.createdAt());
  }

  private static BigDecimal usd(long microUsd) {
    return BigDecimal.valueOf(microUsd, 6);
  }
}
