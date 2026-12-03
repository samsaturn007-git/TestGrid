package dev.testgrid.api.support;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * PRD-09 FR-7 for the API: a loopback stand-in for BrowserStack Automate's REST API, answering with
 * the same fixture files as the worker's mock ({@code worker/test/mocks/browserstack}), so both
 * clients are tested against one set of documented shapes. Never a real network.
 */
public final class BrowserStackMock implements AutoCloseable {

  public enum Scenario {
    SUCCESS,
    UNAUTHORIZED,
    FORBIDDEN,
    /** The first {@code failures} calls answer 429 with {@code Retry-After: 1}. */
    RATE_LIMITED,
    /** Like RATE_LIMITED without the header. */
    RATE_LIMITED_NO_HEADER,
    /** 429 asking for 120 s, more than the client waits. */
    RATE_LIMITED_LONG,
    /** The first {@code failures} calls answer 503. */
    SERVER_ERROR,
    /** Accepts the request and answers after 2 s. */
    SLOW,
    /** Every id is unknown (the documented 404). */
    NOT_FOUND
  }

  public record Request(String method, String path, String authorization) {}

  public static final Path FIXTURES =
      Path.of("..", "worker", "test", "mocks", "browserstack", "fixtures");
  private static final String FIXTURE_BUILD_NAME = "testgrid-run-0001";
  private static final Pattern SESSION =
      Pattern.compile("^/automate/sessions/([0-9a-f]{40})\\.json$");
  private static final Pattern BUILD = Pattern.compile("^/automate/builds/([0-9a-f]{40})\\.json$");

  private final HttpServer server;
  private final String expectedAuth;
  private final List<Request> requests = Collections.synchronizedList(new ArrayList<>());
  private final AtomicInteger failed = new AtomicInteger();
  private volatile Scenario scenario = Scenario.SUCCESS;
  private volatile int failures = 2;
  private volatile String buildName = FIXTURE_BUILD_NAME;

  public BrowserStackMock(String username, String accessKey) {
    this.expectedAuth =
        "Basic "
            + Base64.getEncoder()
                .encodeToString((username + ":" + accessKey).getBytes(StandardCharsets.UTF_8));
    try {
      server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    server.setExecutor(Executors.newCachedThreadPool());
    server.createContext("/", this::handle);
    server.start();
  }

  public String url() {
    return "http://127.0.0.1:" + server.getAddress().getPort();
  }

  public BrowserStackMock scenario(Scenario scenario, int failures) {
    this.scenario = scenario;
    this.failures = failures;
    this.failed.set(0);
    return this;
  }

  /** The name the build fixture answers with (the sync verifies it is {@code testgrid-<runId>}). */
  public BrowserStackMock buildName(String name) {
    this.buildName = name;
    return this;
  }

  public List<Request> requests() {
    synchronized (requests) {
      return List.copyOf(requests);
    }
  }

  public void reset() {
    requests.clear();
    scenario(Scenario.SUCCESS, 2);
    buildName = FIXTURE_BUILD_NAME;
  }

  private static String fixture(String name) {
    try {
      return Files.readString(FIXTURES.resolve(name + ".json"));
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  private void handle(HttpExchange exchange) throws IOException {
    try (exchange) {
      String path = exchange.getRequestURI().getRawPath();
      String auth = exchange.getRequestHeaders().getFirst("Authorization");
      requests.add(
          new Request(exchange.getRequestMethod(), exchange.getRequestURI().toString(), auth));
      if (scenario == Scenario.SLOW) {
        try {
          Thread.sleep(2000);
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
          return;
        }
      }
      if (!expectedAuth.equals(auth) || scenario == Scenario.UNAUTHORIZED) {
        send(exchange, 401, "{\"message\":\"Unauthorized\"}");
        return;
      }
      switch (scenario) {
        case FORBIDDEN -> {
          send(exchange, 403, "{\"message\":\"Forbidden\"}");
          return;
        }
        case RATE_LIMITED, RATE_LIMITED_NO_HEADER, RATE_LIMITED_LONG -> {
          if (scenario == Scenario.RATE_LIMITED_LONG || failed.getAndIncrement() < failures) {
            if (scenario == Scenario.RATE_LIMITED) {
              exchange.getResponseHeaders().add("Retry-After", "1");
            } else if (scenario == Scenario.RATE_LIMITED_LONG) {
              exchange.getResponseHeaders().add("Retry-After", "120");
            }
            send(exchange, 429, "{\"message\":\"Too Many Requests\"}");
            return;
          }
        }
        case SERVER_ERROR -> {
          if (failed.getAndIncrement() < failures) {
            send(exchange, 503, "{\"message\":\"Service Unavailable\"}");
            return;
          }
        }
        case NOT_FOUND -> {
          send(exchange, 404, "{\"message\":\"does not exist\"}");
          return;
        }
        default -> {}
      }
      if (!"GET".equals(exchange.getRequestMethod())) {
        send(exchange, 404, "{\"message\":\"Not Found\"}");
      } else if (SESSION.matcher(path).matches()) {
        send(exchange, 200, fixture("session"));
      } else if (BUILD.matcher(path).matches()) {
        send(exchange, 200, fixture("build").replace(FIXTURE_BUILD_NAME, buildName));
      } else {
        send(exchange, 404, "{\"message\":\"Not Found\"}");
      }
    }
  }

  private static void send(HttpExchange exchange, int status, String body) throws IOException {
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().set("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, bytes.length);
    exchange.getResponseBody().write(bytes);
  }

  @Override
  public void close() {
    server.stop(0);
  }
}
