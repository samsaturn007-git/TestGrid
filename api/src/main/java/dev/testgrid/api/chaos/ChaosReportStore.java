package dev.testgrid.api.chaos;

import dev.testgrid.api.common.LogSafe;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.ProblemType;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * PRD-10 FR-6 (N47): the chaos runner's reports, read from a read-only folder ({@code
 * docs/evidence/chaos} bind-mounted into the API). Only folder names of the report shape are looked
 * at, only their {@code results.json} is read, at most 20 MB each, and a file that doesn't have the
 * runner's shape is skipped rather than half-served.
 */
@Component
public class ChaosReportStore {

  private static final Logger log = LoggerFactory.getLogger(ChaosReportStore.class);

  /** The same shape the runner writes (chaos/src/report.ts REPORT_ID). */
  public static final Pattern REPORT_ID = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}(-\\d{1,3})?$");

  static final long MAX_BYTES = 20L * 1024 * 1024;

  private final Path root;
  private final JsonMapper mapper;

  public ChaosReportStore(
      @Value("${testgrid.chaos.reports-root:/var/lib/testgrid/chaos-reports}") String root,
      JsonMapper mapper) {
    this.root = Path.of(root).toAbsolutePath().normalize();
    this.mapper = mapper;
  }

  public List<ChaosReportView.Summary> list() {
    if (!Files.isDirectory(root)) {
      return List.of();
    }
    List<ChaosReportView.Summary> out = new ArrayList<>();
    try (Stream<Path> dirs = Files.list(root)) {
      for (Path dir : dirs.toList()) {
        String id = dir.getFileName().toString();
        if (REPORT_ID.matcher(id).matches()) {
          read(id).map(ChaosReportStore::summary).ifPresent(out::add);
        }
      }
    } catch (IOException e) {
      log.warn("chaos reports could not be listed: {}", e.toString());
    }
    out.sort(Comparator.comparing(ChaosReportView.Summary::startedAt).reversed());
    return out;
  }

  public ChaosReportView.Report get(String id) {
    if (!REPORT_ID.matcher(id).matches()) {
      throw new ApiProblemException(ProblemType.NOT_FOUND, "chaos report " + id + " not found");
    }
    return read(id)
        .orElseThrow(() ->
            new ApiProblemException(ProblemType.NOT_FOUND, "chaos report " + id + " not found"));
  }

  private Optional<ChaosReportView.Report> read(String id) {
    Path file = root.resolve(id).resolve("results.json").normalize();
    if (!file.startsWith(root) || !Files.isRegularFile(file)) {
      return Optional.empty();
    }
    try {
      if (Files.size(file) > MAX_BYTES) {
        log.warn(
            "chaos report {} skipped: results.json is over {} bytes", LogSafe.value(id), MAX_BYTES);
        return Optional.empty();
      }
      return Optional.of(map(id, mapper.readTree(Files.readString(file))));
    } catch (IOException | JacksonException | IllegalArgumentException | NullPointerException e) {
      log.warn("chaos report {} skipped: {}", LogSafe.value(id), LogSafe.value(e));
      return Optional.empty();
    }
  }

  private static ChaosReportView.Summary summary(ChaosReportView.Report r) {
    return new ChaosReportView.Summary(
        r.id(),
        r.command(),
        r.startedAt(),
        r.finishedAt(),
        r.drills().size(),
        r.iterations().size(),
        (int) r.iterations().stream().filter(ChaosReportView.Iteration::ok).count());
  }

  private static String text(JsonNode node, String field) {
    JsonNode value = node.get(field);
    if (value == null || !value.isString()) {
      throw new IllegalArgumentException("missing " + field);
    }
    return value.asString();
  }

  private static Long nullableLong(JsonNode node) {
    return node == null || node.isNull() ? null : node.asLong();
  }

  private static List<JsonNode> array(JsonNode node, String field) {
    JsonNode value = node.get(field);
    List<JsonNode> out = new ArrayList<>();
    if (value != null && value.isArray()) {
      value.forEach(out::add);
    }
    return out;
  }

  /** {@code runs[i]} pairs with {@code recoveryMs[i]} in the runner's file. */
  private static List<ChaosReportView.RunRecovery> runs(JsonNode iteration) {
    List<JsonNode> ids = array(iteration, "runs");
    List<JsonNode> times = array(iteration, "recoveryMs");
    List<ChaosReportView.RunRecovery> out = new ArrayList<>();
    for (int i = 0; i < ids.size(); i++) {
      out.add(
          new ChaosReportView.RunRecovery(
              UUID.fromString(ids.get(i).asString()),
              i < times.size() ? nullableLong(times.get(i)) : null));
    }
    return out;
  }

  /** The runner's results.json (chaos/src/main.ts) into the served view. */
  static ChaosReportView.Report map(String id, JsonNode json) {
    Map<String, String> environment = new LinkedHashMap<>();
    JsonNode env = json.get("environment");
    if (env != null && env.isObject()) {
      env.properties().forEach(e -> environment.put(e.getKey(), e.getValue().asString()));
    }
    List<ChaosReportView.Drill> drills =
        array(json, "summaries").stream()
            .map(s -> {
              Map<String, Integer> violations = new LinkedHashMap<>();
              JsonNode v = s.get("violations");
              if (v != null && v.isObject()) {
                v.properties().forEach(e -> violations.put(e.getKey(), e.getValue().asInt()));
              }
              JsonNode recovery = s.get("recoveryMs");
              return new ChaosReportView.Drill(
                  text(s, "drill"),
                  s.get("iterations").asInt(),
                  s.get("passed").asInt(),
                  violations,
                  recovery == null ? null : nullableLong(recovery.get("median")),
                  recovery == null ? null : nullableLong(recovery.get("max")),
                  s.get("consistent").asBoolean(),
                  array(s, "failures").stream()
                      .map(f ->
                          new ChaosReportView.Failure(f.get("iteration").asInt(), text(f, "cause")))
                      .toList());
            })
            .toList();
    List<ChaosReportView.Iteration> iterations =
        array(json, "iterations").stream()
            .map(it ->
                new ChaosReportView.Iteration(
                    text(it, "drill"),
                    it.get("iteration").asInt(),
                    it.get("ok").asBoolean(),
                    it.get("seconds").asInt(),
                    runs(it),
                    it.get("error") == null || it.get("error").isNull()
                        ? null
                        : it.get("error").asString(),
                    array(it, "checks").stream()
                        .map(c ->
                            new ChaosReportView.Check(
                                text(c, "name"), c.get("ok").asBoolean(), text(c, "detail")))
                        .toList(),
                    array(it, "after").stream()
                        .map(i ->
                            new ChaosReportView.Invariant(
                                text(i, "invariant"),
                                text(i, "title"),
                                i.get("ok").asBoolean(),
                                array(i, "violatingRows").size()))
                        .toList()))
            .toList();
    return new ChaosReportView.Report(
        id,
        text(json, "command"),
        Instant.parse(text(json, "startedAt")),
        Instant.parse(text(json, "finishedAt")),
        environment,
        drills,
        iterations);
  }
}
