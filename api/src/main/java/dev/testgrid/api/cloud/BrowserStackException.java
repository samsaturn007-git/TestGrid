package dev.testgrid.api.cloud;

import dev.testgrid.api.domain.ErrorClass;

/**
 * A failed BrowserStack REST call (PRD-09 FR-5). The message names the method and route only: never
 * a credential, a full URL or a response body.
 */
public class BrowserStackException extends RuntimeException {

  public enum Kind {
    AUTH,
    FORBIDDEN,
    NOT_FOUND,
    RATE_LIMITED,
    TIMEOUT,
    UNAVAILABLE,
    BAD_RESPONSE
  }

  private final Kind kind;
  private final Integer status;

  public BrowserStackException(Kind kind, String message, Integer status) {
    super(message);
    this.kind = kind;
    this.status = status;
  }

  public Kind kind() {
    return kind;
  }

  /** The HTTP status, or null when there was no answer. */
  public Integer status() {
    return status;
  }

  /**
   * FR-5: wrong or refused credentials are CONFIG; what the network or BrowserStack may recover
   * from is NETWORK; an unknown id or an unexpected answer is UNKNOWN.
   */
  public ErrorClass errorClass() {
    return switch (kind) {
      case AUTH, FORBIDDEN -> ErrorClass.CONFIG;
      case NOT_FOUND, BAD_RESPONSE -> ErrorClass.UNKNOWN;
      case RATE_LIMITED, TIMEOUT, UNAVAILABLE -> ErrorClass.NETWORK;
    };
  }

  /** Worth trying again on a later pass (the client already retried within this call). */
  public boolean transientFailure() {
    return errorClass() == ErrorClass.NETWORK;
  }
}
