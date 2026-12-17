package dev.testgrid.api.explainer;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * The structured evidence of one request (PRD-15 FR-3), exactly as it is sent and stored. {@code
 * promptVersion} names the prompt and this shape together, so stored rows stay interpretable.
 */
public record Evidence(String promptVersion, UUID failureGroupId, List<ExplanationSource> sources) {

  public Evidence {
    sources = List.copyOf(sources);
  }

  Set<String> sourceIds() {
    return sources.stream().map(ExplanationSource::id).collect(Collectors.toUnmodifiableSet());
  }
}
