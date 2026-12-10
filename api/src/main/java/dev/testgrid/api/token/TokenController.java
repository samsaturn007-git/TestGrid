package dev.testgrid.api.token;

import dev.testgrid.api.problem.ProblemBody;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Contracts §4 {@code /tokens} (PRD-12 FR-1). Every endpoint needs the {@code admin} scope. */
@RestController
@RequestMapping(path = "/api/v1")
@Tag(name = "tokens")
public class TokenController {

  private static final String PROBLEM = MediaType.APPLICATION_PROBLEM_JSON_VALUE;

  private final TokenService tokens;

  public TokenController(TokenService tokens) {
    this.tokens = tokens;
  }

  @GetMapping(path = "/tokens", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "listTokens",
      summary = "API tokens, newest first (at most 200); never the secret or its hash")
  @ApiResponse(
      responseCode = "200",
      description = "The tokens",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = TokenList.class)))
  public TokenList list() {
    return tokens.list();
  }

  @PostMapping(
      path = "/tokens",
      consumes = MediaType.APPLICATION_JSON_VALUE,
      produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "createToken",
      summary = "Create a personal token; the secret is in this answer only",
      description =
          "Only its sha256 is stored. expiresInDays 1-365 (database clock). Names ci, ui, admin,"
              + " local and system are reserved: 409 token-conflict, as is a name in use."
              + " Audited as API_TOKEN_CREATED.")
  @ApiResponse(
      responseCode = "201",
      description = "The token and its secret",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = CreatedToken.class)))
  @ApiResponse(
      responseCode = "400",
      description = "validation-failed",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "409",
      description = "token-conflict",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public ResponseEntity<CreatedToken> create(@Valid @RequestBody CreateTokenRequest request) {
    CreatedToken created = tokens.create(request);
    return ResponseEntity.created(URI.create("/api/v1/tokens/" + created.token().id()))
        .header("Cache-Control", "no-store")
        .body(created);
  }

  @DeleteMapping(path = "/tokens/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
  @Operation(
      operationId = "revokeToken",
      summary = "Revoke a personal token now",
      description =
          "The row is kept, revoked. Revoking one already revoked changes nothing. A token from"
              + " the environment is 409 token-conflict: unset its variable instead.")
  @ApiResponse(
      responseCode = "200",
      description = "The token, revoked",
      content =
          @Content(
              mediaType = MediaType.APPLICATION_JSON_VALUE,
              schema = @Schema(implementation = TokenView.class)))
  @ApiResponse(
      responseCode = "404",
      description = "not-found",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  @ApiResponse(
      responseCode = "409",
      description = "token-conflict",
      content = @Content(mediaType = PROBLEM, schema = @Schema(implementation = ProblemBody.class)))
  public TokenView revoke(@PathVariable UUID id) {
    return tokens.revoke(id);
  }
}
