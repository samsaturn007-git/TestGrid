package dev.testgrid.api.internal;

import dev.testgrid.api.auth.ProblemWriter;
import dev.testgrid.api.problem.ProblemType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * FR-2. The internal port serves only {@code /internal/*} and the public port never does: a request
 * on the wrong port gets the same 404 as a path that doesn't exist, so the public surface doesn't
 * reveal the worker API. Runs before Spring Security; the service token itself is checked in the
 * {@code /internal} filter chain ({@link WorkerTokenFilter}, PRD-12 FR-1).
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 5)
public class InternalAccessFilter extends OncePerRequestFilter {

  static final String INTERNAL_PREFIX = "/internal/";

  private final InternalServerConfig.InternalConnector internal;
  private final boolean enabled;
  private final ProblemWriter problems;

  InternalAccessFilter(
      InternalServerConfig.InternalConnector internal,
      InternalApiProperties properties,
      ProblemWriter problems) {
    this.internal = internal;
    this.enabled = properties.enabled();
    this.problems = problems;
  }

  @Override
  protected void doFilterInternal(
      HttpServletRequest request, HttpServletResponse response, FilterChain chain)
      throws ServletException, IOException {
    boolean internalPath = request.getRequestURI().startsWith(INTERNAL_PREFIX);
    boolean internalPort = enabled && request.getLocalPort() == internal.localPort();
    if (internalPath != internalPort) {
      problems.write(request, response, ProblemType.NOT_FOUND, "no such resource");
      return;
    }
    chain.doFilter(request, response);
  }
}
