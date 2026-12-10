package dev.testgrid.api.token;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.List;

/**
 * Body of {@code POST /api/v1/tokens} (PRD-12 FR-1). A personal token always expires: 1-365 days
 * after creation on the database clock. {@code scopes} are contracts §3 wire names.
 */
public record CreateTokenRequest(
    @NotNull @Pattern(regexp = "[a-z][a-z0-9-]{0,63}") String name,
    @NotEmpty @Size(max = 6) List<@NotNull String> scopes,
    @NotNull @Min(1) @Max(365) Integer expiresInDays) {}
