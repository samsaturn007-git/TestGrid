package dev.testgrid.api.auth;

import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.ProblemType;
import jakarta.servlet.http.HttpServletRequest;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

/** The token a request presented, once {@link ApiTokenAuthenticationFilter} has verified it. */
public record ApiPrincipal(UUID tokenId, String name, Set<String> scopes) {

  /** The verified token of the current request, if it presented one. */
  public static Optional<ApiPrincipal> current() {
    Authentication auth = SecurityContextHolder.getContext().getAuthentication();
    return auth != null && auth.getPrincipal() instanceof ApiPrincipal p
        ? Optional.of(p)
        : Optional.empty();
  }

  public static Optional<ApiPrincipal> of(HttpServletRequest request) {
    return current();
  }

  /**
   * Who an audit row names: the token's name, or {@code local} when no token is in play (a call
   * from inside the API, such as a test calling a service directly).
   */
  public static String actor() {
    return current().map(ApiPrincipal::name).orElse("local");
  }

  /** 401 without a token; 403 when the token lacks {@code scope}. */
  public static ApiPrincipal require(HttpServletRequest request, ApiScope scope, String why) {
    ApiPrincipal principal =
        current()
            .orElseThrow(() ->
                new ApiProblemException(
                    ProblemType.UNAUTHORIZED,
                    why + " needs an Authorization: Bearer token with " + scope.wire()));
    if (!scope.grantedBy(principal.scopes())) {
      throw new ApiProblemException(
          ProblemType.FORBIDDEN, "token " + principal.name() + " lacks " + scope.wire());
    }
    return principal;
  }
}
