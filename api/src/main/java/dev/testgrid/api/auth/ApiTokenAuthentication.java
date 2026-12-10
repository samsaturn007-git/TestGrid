package dev.testgrid.api.auth;

import java.util.List;
import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

/** A verified API token as Spring Security sees it: the scopes are its authorities. */
public final class ApiTokenAuthentication extends AbstractAuthenticationToken {

  private final ApiPrincipal principal;

  public ApiTokenAuthentication(ApiPrincipal principal) {
    super(principal.scopes().stream().sorted().map(SimpleGrantedAuthority::new).toList());
    this.principal = principal;
    setAuthenticated(true);
  }

  @Override
  public Object getCredentials() {
    // The raw token is never kept after the lookup.
    return null;
  }

  @Override
  public ApiPrincipal getPrincipal() {
    return principal;
  }

  @Override
  public String getName() {
    return principal.name();
  }

  List<String> scopes() {
    return getAuthorities().stream().map(a -> a.getAuthority()).toList();
  }
}
