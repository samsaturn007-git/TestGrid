package dev.testgrid.api.support;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.concurrent.Executors;

/**
 * PRD-15: a loopback stand-in for the Messages API, so the provider adapter is tested with the real
 * SDK and a real HTTP request, never the network. It records every request (headers and body, for
 * AC-2) and answers with whatever the test scripted next.
 */
public final class AnthropicMock implements AutoCloseable {

  public record Request(String method, String path, String apiKey, String body) {}

  public sealed interface Answer {
    record Text(String text, String stopReason) implements Answer {}

    record Status(int status) implements Answer {}

    record Slow(long millis) implements Answer {}
  }

  private final HttpServer server;
  private final List<Request> requests = Collections.synchronizedList(new ArrayList<>());
  private volatile Answer next = new Answer.Status(500);

  public AnthropicMock() {
    try {
      server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
    server.setExecutor(Executors.newFixedThreadPool(4));
    server.createContext("/", this::handle);
    server.start();
  }

  public String baseUrl() {
    return "http://127.0.0.1:" + server.getAddress().getPort();
  }

  public void answer(Answer answer) {
    next = answer;
  }

  public List<Request> requests() {
    return List.copyOf(requests);
  }

  public void reset() {
    requests.clear();
  }

  private void handle(HttpExchange exchange) throws IOException {
    String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
    requests.add(
        new Request(
            exchange.getRequestMethod(),
            exchange.getRequestURI().getPath(),
            credential(exchange),
            body));
    Answer answer = next;
    String json;
    int status = 200;
    switch (answer) {
      case Answer.Slow slow -> {
        try {
          Thread.sleep(slow.millis());
        } catch (InterruptedException e) {
          Thread.currentThread().interrupt();
        }
        json = message("{}", "end_turn");
      }
      case Answer.Status s -> {
        status = s.status();
        json = "{\"type\":\"error\",\"error\":{\"type\":\"api_error\",\"message\":\"mock\"}}";
      }
      case Answer.Text t -> json = message(t.text(), t.stopReason());
    }
    byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().add("Content-Type", "application/json");
    try {
      exchange.sendResponseHeaders(status, bytes.length);
      exchange.getResponseBody().write(bytes);
    } catch (IOException ignored) {
      // The client gave up (the timeout test): nothing to answer.
    } finally {
      exchange.close();
    }
  }

  /** The credential the client sent, from either header the Messages API accepts. */
  private static String credential(HttpExchange exchange) {
    String key = exchange.getRequestHeaders().getFirst("x-api-key");
    if (key != null) {
      return key;
    }
    String auth = exchange.getRequestHeaders().getFirst("Authorization");
    return auth != null && auth.startsWith("Bearer ") ? auth.substring(7) : null;
  }

  private static String message(String text, String stopReason) {
    String escaped = text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n");
    return "{\"id\":\"msg_test_only\",\"type\":\"message\",\"role\":\"assistant\","
        + "\"model\":\"claude-opus-5-5\",\"content\":[{\"type\":\"text\",\"text\":\""
        + escaped
        + "\"}],\"stop_reason\":\""
        + stopReason
        + "\",\"stop_sequence\":null,\"usage\":{\"input_tokens\":2400,\"output_tokens\":180}}";
  }

  @Override
  public void close() {
    server.stop(0);
  }
}
