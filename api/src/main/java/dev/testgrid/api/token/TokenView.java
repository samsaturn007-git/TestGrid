package dev.testgrid.api.token;

import dev.testgrid.api.auth.ApiTokenRepository;
import dev.testgrid.api.common.ApiNullable;
import io.swagger.v3.oas.annotations.media.Schema;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * One API token as an admin sees it. Never the token or its hash. {@code kind} is {@code ENV} for
 * the rows the environment seeds ({@code ci}, {@code ui}, {@code admin}) and {@code PERSONAL} for
 * those {@code POST /tokens} made.
 */
@Schema(name = "ApiToken")
public record TokenView(
    UUID id,
    String name,
    String kind,
    List<String> scopes,
    @ApiNullable Instant expiresAt,
    @ApiNullable Instant lastUsedAt,
    @ApiNullable Instant revokedAt,
    Instant createdAt,
    @ApiNullable String createdBy) {

  static TokenView of(ApiTokenRepository.Listed row) {
    return new TokenView(
        row.id(),
        row.name(),
        row.kind(),
        row.scopes(),
        row.expiresAt(),
        row.lastUsedAt(),
        row.revokedAt(),
        row.createdAt(),
        row.createdBy());
  }
}
