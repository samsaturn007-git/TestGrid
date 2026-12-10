package dev.testgrid.api.internal;

import dev.testgrid.api.auth.ProblemWriter;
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
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * PRD-03 FR-2, PRD-12 FR-1: the {@code /internal} filter chain's authentication. Every request
 * needs {@code Authorization: Bearer <TESTGRID_WORKER_TOKEN>}; anything else is {@code 401} here,
 * before authorization runs.
 */
public class WorkerTokenFilter extends OncePerRequestFilter {

  public static final String ROLE = "ROLE_WORKER";
  private static final Logger log = LoggerFactory.getLogger(WorkerTokenFilter.class);
  private static final String BEARER = "Bearer ";

  private final byte[] tokenHash;
  private final ProblemWriter problems;

  public WorkerTokenFilter(InternalApiProperties properties, ProblemWriter problems) {
    this.tokenHash =
        properties.enabled()
            ? Hashing.sha256(properties.workerToken().getBytes(StandardCharsets.UTF_8))
            : null;
    this.problems = problems;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    if (!validToken(request.getHeader(HttpHeaders.AUTHORIZATION))) {
      // Never log the header itself: it may be a real token with one typo.
      log.warn(
          "rejected worker API call without a valid service token: {}",
          LogSafe.value(request.getRequestURI()));
      problems.write(
          request, response, ProblemType.UNAUTHORIZED, "a valid service token is required");
      return;
    }
    SecurityContext context = SecurityContextHolder.createEmptyContext();
    context.setAuthentication(
        UsernamePasswordAuthenticationToken.authenticated(
            "worker", null, List.of(new SimpleGrantedAuthority(ROLE))));
    SecurityContextHolder.setContext(context);
    try {
      chain.doFilter(request, response);
    } finally {
      SecurityContextHolder.clearContext();
    }
  }

  /**
   * Hash both sides, then compare with {@link MessageDigest#isEqual}, which takes the same time
   * whatever the first differing byte is. Hashing first also hides the token's length.
   */
  private boolean validToken(String header) {
    if (tokenHash == null || header == null || !header.startsWith(BEARER)) {
      return false;
    }
    byte[] presented =
        Hashing.sha256(header.substring(BEARER.length()).getBytes(StandardCharsets.UTF_8));
    return MessageDigest.isEqual(presented, tokenHash);
  }
}
