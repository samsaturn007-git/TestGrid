package dev.testgrid.api.auth;

import dev.testgrid.api.internal.InternalApiProperties;
import dev.testgrid.api.internal.WorkerTokenFilter;
import dev.testgrid.api.problem.ProblemType;
import jakarta.servlet.DispatcherType;
import java.util.List;
import org.springframework.boot.autoconfigure.condition.ConditionalOnWebApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.AuthenticationEntryPoint;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.access.AccessDeniedHandler;
import org.springframework.security.web.access.intercept.AuthorizationFilter;
import org.springframework.security.web.authentication.AnonymousAuthenticationFilter;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;

/**
 * PRD-12 FR-1, FR-2: one Spring Security filter chain per surface.
 *
 * <ul>
 *   <li>{@code /internal/**}: the worker's service token, nothing else ({@link WorkerTokenFilter}).
 *   <li>{@code /api/**}: personal and environment API tokens with scopes ({@link
 *       ApiTokenAuthenticationFilter}, {@link ApiAccessPolicy}), CORS for the dashboard's origin,
 *       then per-token rate limits.
 *   <li>everything else ({@code /healthz}, {@code /readyz}, the actuator on its own port): open,
 *       and none of it reveals more than {@code UP}/{@code DOWN} or metrics.
 * </ul>
 *
 * CSRF protection is off on purpose (ADR-007): every caller sends a bearer token in a header, which
 * a cross-site page can't make a browser attach, and the API sets and reads no cookies. Sessions
 * are stateless for the same reason.
 */
@Configuration(proxyBeanMethods = false)
@ConditionalOnWebApplication(type = ConditionalOnWebApplication.Type.SERVLET)
public class SecurityConfig {

  @Bean
  @Order(1)
  SecurityFilterChain internalChain(
      HttpSecurity http, InternalApiProperties internal, ProblemWriter problems) throws Exception {
    stateless(http, problems)
        .securityMatcher("/internal/**")
        .addFilterBefore(
            new WorkerTokenFilter(internal, problems), AnonymousAuthenticationFilter.class)
        .authorizeHttpRequests(a ->
            a.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR)
                .permitAll()
                .anyRequest()
                .hasAuthority(WorkerTokenFilter.ROLE));
    return http.build();
  }

  @Bean
  @Order(2)
  SecurityFilterChain apiChain(
      HttpSecurity http,
      ApiTokenRepository tokens,
      ProblemWriter problems,
      AuthProperties auth,
      RateLimitProperties limits)
      throws Exception {
    stateless(http, problems)
        .securityMatcher("/api/**")
        .cors(c -> c.configurationSource(cors(auth.webOrigins())))
        .addFilterBefore(
            new ApiTokenAuthenticationFilter(tokens, problems), AnonymousAuthenticationFilter.class)
        .addFilterAfter(new RateLimitFilter(limits, problems), AuthorizationFilter.class)
        // An SSE stream's async dispatches and error dispatches were authorized on the way in.
        .authorizeHttpRequests(a ->
            a.dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR)
                .permitAll()
                .anyRequest()
                .access(new ScopeAuthorizationManager()));
    return http.build();
  }

  @Bean
  @Order(3)
  SecurityFilterChain openChain(HttpSecurity http, ProblemWriter problems) throws Exception {
    stateless(http, problems).authorizeHttpRequests(a -> a.anyRequest().permitAll());
    return http.build();
  }

  private static HttpSecurity stateless(HttpSecurity http, ProblemWriter problems)
      throws Exception {
    return http.csrf(AbstractHttpConfigurer::disable)
        .httpBasic(AbstractHttpConfigurer::disable)
        .formLogin(AbstractHttpConfigurer::disable)
        .logout(AbstractHttpConfigurer::disable)
        .requestCache(AbstractHttpConfigurer::disable)
        .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
        .exceptionHandling(e ->
            e.authenticationEntryPoint(unauthorized(problems))
                .accessDeniedHandler(forbidden(problems)));
  }

  private static AuthenticationEntryPoint unauthorized(ProblemWriter problems) {
    return (request, response, e) ->
        problems.write(
            request,
            response,
            ProblemType.UNAUTHORIZED,
            ApiAccessPolicy.requiredScope(request.getMethod(), request.getRequestURI())
                .map(s -> "this endpoint needs an Authorization: Bearer token with " + s.wire())
                .orElse("this endpoint needs an Authorization: Bearer token"));
  }

  private static AccessDeniedHandler forbidden(ProblemWriter problems) {
    return (request, response, e) -> {
      Object missing = request.getAttribute(ScopeAuthorizationManager.MISSING_SCOPE);
      String who = ApiPrincipal.current().map(p -> "token " + p.name()).orElse("this caller");
      problems.write(
          request,
          response,
          ProblemType.FORBIDDEN,
          missing instanceof ApiScope s ? who + " lacks " + s.wire() : who + " may not do this");
    };
  }

  /**
   * FR-2: only the dashboard's own origins, and only what it sends. No credentials mode: the token
   * travels in a header the page sets itself.
   */
  static UrlBasedCorsConfigurationSource cors(List<String> origins) {
    CorsConfiguration config = new CorsConfiguration();
    config.setAllowedOrigins(origins);
    config.setAllowedMethods(List.of("GET", "POST", "PUT", "DELETE"));
    config.setAllowedHeaders(
        List.of(
            HttpHeaders.AUTHORIZATION,
            HttpHeaders.CONTENT_TYPE,
            HttpHeaders.ACCEPT,
            "Last-Event-ID",
            "traceparent",
            "X-Request-Id"));
    config.setExposedHeaders(
        List.of(
            "X-Request-Id", HttpHeaders.RETRY_AFTER, "Idempotent-Replay", HttpHeaders.LOCATION));
    config.setAllowCredentials(false);
    config.setMaxAge(600L);
    UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
    source.registerCorsConfiguration("/api/**", config);
    return source;
  }
}
