package dev.testgrid.api.auth;

import dev.testgrid.api.common.Hashing;
import dev.testgrid.api.common.LogSafe;
import dev.testgrid.api.problem.ProblemType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Optional;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * PRD-08 FR-5, PRD-12 FR-1. In the {@code /api} filter chain: a request that carries {@code
 * Authorization} must carry a valid token. A malformed, unknown, revoked or expired one is {@code
 * 401} at once, so a bad token never falls back to an anonymous call. A valid one becomes the
 * request's {@link ApiTokenAuthentication}; the scope check is {@link ApiAccessPolicy}'s, in the
 * chain's authorization step. Requests without the header go on as anonymous and are refused there,
 * except the signed artifact content link.
 */
public class ApiTokenAuthenticationFilter extends OncePerRequestFilter {

  private static final Logger log = LoggerFactory.getLogger(ApiTokenAuthenticationFilter.class);
  private static final Pattern BEARER = Pattern.compile("Bearer ([\\x21-\\x7e]{1,512})");

  private final ApiTokenRepository tokens;
  private final ProblemWriter problems;

  public ApiTokenAuthenticationFilter(ApiTokenRepository tokens, ProblemWriter problems) {
    this.tokens = tokens;
    this.problems = problems;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    String header = request.getHeader(HttpHeaders.AUTHORIZATION);
    if (header == null) {
      chain.doFilter(request, response);
      return;
    }
    var match = BEARER.matcher(header);
    if (!match.matches()) {
      problems.write(
          request, response, ProblemType.UNAUTHORIZED, "Authorization must be Bearer <token>");
      return;
    }
    // Looked up by its sha256: the stored hash is all the database ever sees, and the lookup can't
    // leak anything an attacker could steer, because they can't choose the hash of their guess.
    byte[] presented = Hashing.sha256(match.group(1).getBytes(StandardCharsets.UTF_8));
    Optional<ApiTokenRepository.Stored> stored = tokens.findByHash(presented);
    if (stored.isEmpty() || !MessageDigest.isEqual(presented, stored.get().hash())) {
      // Never log the header: it may be a real token with one typo.
      log.warn(
          "rejected an unknown API token on {} {}",
          LogSafe.value(request.getMethod()),
          LogSafe.value(request.getRequestURI()));
      problems.write(request, response, ProblemType.UNAUTHORIZED, "the token is not valid");
      return;
    }
    ApiTokenRepository.Stored token = stored.get();
    if (!token.usable()) {
      log.warn("rejected token {}: {}", token.name(), token.unusableWhy());
      problems.write(
          request, response, ProblemType.UNAUTHORIZED, "the token is " + token.unusableWhy());
      return;
    }
    tokens.touch(token.id());
    SecurityContext context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(
        new ApiTokenAuthentication(new ApiPrincipal(token.id(), token.name(), token.scopes())));
    SecurityContextHolder.setContext(context);
    try {
      chain.doFilter(request, response);
    } finally {
      SecurityContextHolder.clearContext();
    }
  }
}
