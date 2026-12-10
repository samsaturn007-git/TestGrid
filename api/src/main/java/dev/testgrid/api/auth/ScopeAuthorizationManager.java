package dev.testgrid.api.auth;

import dev.testgrid.api.common.LogSafe;
import java.util.Optional;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.authorization.AuthorizationDecision;
import org.springframework.security.authorization.AuthorizationManager;
import org.springframework.security.authorization.AuthorizationResult;
import org.springframework.security.core.Authentication;
import org.springframework.security.web.access.intercept.RequestAuthorizationContext;

/**
 * Grants a request when its token holds the scope {@link ApiAccessPolicy} names for it (or {@code
 * admin}). An anonymous request is denied, which Spring Security answers with the {@code 401} entry
 * point; a token without the scope gets the {@code 403} handler.
 */
final class ScopeAuthorizationManager implements AuthorizationManager<RequestAuthorizationContext> {

  private static final Logger log = LoggerFactory.getLogger(ScopeAuthorizationManager.class);

  @Override
  public AuthorizationResult authorize(
      Supplier<? extends Authentication> authentication, RequestAuthorizationContext context) {
    var request = context.getRequest();
    Optional<ApiScope> needed =
        ApiAccessPolicy.requiredScope(request.getMethod(), request.getRequestURI());
    if (needed.isEmpty()) {
      return new AuthorizationDecision(true);
    }
    if (!(authentication.get() instanceof ApiTokenAuthentication token)) {
      return new AuthorizationDecision(false);
    }
    boolean granted = needed.get().grantedBy(token.scopes());
    if (!granted) {
      log.warn(
          "token {} lacks {} for {} {}",
          token.getName(),
          needed.get().wire(),
          LogSafe.value(request.getMethod()),
          LogSafe.value(request.getRequestURI()));
      request.setAttribute(MISSING_SCOPE, needed.get());
    }
    return new AuthorizationDecision(granted);
  }

  /** Lets the 403 handler name the scope that was missing. */
  static final String MISSING_SCOPE = ScopeAuthorizationManager.class.getName() + ".missing";
}
