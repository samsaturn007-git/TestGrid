package dev.testgrid.api.token;

import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.auth.ApiPrincipal;
import dev.testgrid.api.auth.ApiScope;
import dev.testgrid.api.auth.ApiTokenRepository;
import dev.testgrid.api.common.Hashing;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** PRD-12 FR-1: personal tokens. Every change is audited with the admin token that made it. */
@Service
public class TokenService {

  /** Names only the environment can hold. */
  static final Set<String> RESERVED = Set.of("ci", "ui", "admin", "local", "system");

  static final String PREFIX = "tgp_";
  private static final int LIST_LIMIT = 200;
  private static final Logger log = LoggerFactory.getLogger(TokenService.class);
  private static final SecureRandom RANDOM = new SecureRandom();

  private final ApiTokenRepository tokens;
  private final AuditRepository audit;

  TokenService(ApiTokenRepository tokens, AuditRepository audit) {
    this.tokens = tokens;
    this.audit = audit;
  }

  public TokenList list() {
    return new TokenList(tokens.list(LIST_LIMIT).stream().map(TokenView::of).toList());
  }

  @Transactional
  public CreatedToken create(CreateTokenRequest request) {
    List<String> scopes = request.scopes().stream().distinct().sorted().toList();
    for (String scope : scopes) {
      if (ApiScope.fromWire(scope).isEmpty()) {
        throw new ApiProblemException(
            ProblemType.VALIDATION_FAILED,
            "unknown scope",
            List.of(new FieldError("scopes", "unknown scope " + safe(scope))));
      }
    }
    if (RESERVED.contains(request.name())) {
      throw new ApiProblemException(
          ProblemType.TOKEN_CONFLICT, request.name() + " is reserved for the environment's tokens");
    }
    // 32 random bytes: 256 bits, so guessing is hopeless and the sha256 lookup needs no salt. The
    // prefix lets secret scanners and humans recognise a TestGrid token in a paste.
    byte[] raw = new byte[32];
    RANDOM.nextBytes(raw);
    String secret = PREFIX + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    byte[] hash = Hashing.sha256(secret.getBytes(StandardCharsets.UTF_8));
    String actor = ApiPrincipal.actor();
    ApiTokenRepository.Listed row =
        tokens
            .insertPersonal(request.name(), hash, scopes, request.expiresInDays(), actor)
            .orElseThrow(() ->
                new ApiProblemException(
                    ProblemType.TOKEN_CONFLICT, "a token named " + request.name() + " exists"));
    Map<String, Object> metadata = new LinkedHashMap<>();
    metadata.put("name", row.name());
    metadata.put("scopes", scopes);
    metadata.put("expiresAt", row.expiresAt().toString());
    audit.record(actor, "API_TOKEN_CREATED", "api_token", row.id(), metadata);
    log.info("token {} created by {} scopes={}", row.name(), actor, scopes);
    return new CreatedToken(TokenView.of(row), secret);
  }

  /** Revokes a personal token; revoking one already revoked changes nothing. */
  @Transactional
  public TokenView revoke(UUID id) {
    ApiTokenRepository.Listed before =
        tokens
            .findById(id)
            .orElseThrow(() -> new ApiProblemException(ProblemType.NOT_FOUND, "no such token"));
    if (!before.kind().equals("PERSONAL")) {
      throw new ApiProblemException(
          ProblemType.TOKEN_CONFLICT,
          before.name() + " comes from the environment; unset its variable to revoke it");
    }
    if (tokens.revokePersonal(id)) {
      String actor = ApiPrincipal.actor();
      audit.record(actor, "API_TOKEN_REVOKED", "api_token", id, Map.of("name", before.name()));
      log.info("token {} revoked by {}", before.name(), actor);
    }
    return TokenView.of(tokens.findById(id).orElseThrow());
  }

  /** A scope echoed back in an error, cut short and stripped to plain characters. */
  private static String safe(String value) {
    String plain = value.replaceAll("[^A-Za-z0-9:_-]", "?");
    return plain.length() > 40 ? plain.substring(0, 40) + "…" : plain;
  }
}
