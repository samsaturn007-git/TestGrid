package dev.testgrid.api.visual;

import dev.testgrid.api.artifact.ArtifactKind;
import dev.testgrid.api.artifact.ArtifactRejectedException;
import dev.testgrid.api.artifact.SingleFilePart;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import jakarta.servlet.http.HttpServletRequest;
import java.io.IOException;
import java.net.URI;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Contracts §7 {@code POST
 * /internal/v1/attempts/{attemptId}/snapshots?caseKey=&name=&viewport=&browserVersion=} (PRD-14).
 * The worker's service token and the attempt's lease token, as for artifacts; the body is a {@code
 * multipart/form-data} with one {@code file} part, a PNG of at most 5 MB. {@code 201} with the
 * comparison when it was made now, {@code 200} with the same one for a retried upload.
 */
@RestController
@RequestMapping(path = "/internal/v1", produces = MediaType.APPLICATION_JSON_VALUE)
class VisualCaptureController {

  static final String LEASE_HEADER = "X-TestGrid-Lease-Token";
  private static final long MULTIPART_OVERHEAD = 16 * 1024;
  private static final Pattern LEASE_TOKEN = Pattern.compile("^[A-Za-z0-9_-]{1,200}$");
  private static final Pattern KEY = Pattern.compile("^[a-z0-9]+(-[a-z0-9]+)*$");
  private static final Map<String, Pattern> PARAMS =
      Map.of(
          "caseKey",
          KEY,
          "name",
          KEY,
          "viewport",
          Pattern.compile("^[1-9][0-9]{1,3}x[1-9][0-9]{1,3}$"),
          "browserVersion",
          Pattern.compile("^[0-9]+(\\.[0-9]+){0,3}$"));

  private final VisualCaptureService captures;

  VisualCaptureController(VisualCaptureService captures) {
    this.captures = captures;
  }

  @PostMapping("/attempts/{attemptId}/snapshots")
  ResponseEntity<VisualCaptureView> upload(@PathVariable UUID attemptId, HttpServletRequest request)
      throws IOException {
    VisualCaptureService.Capture capture = capture(request);
    String leaseToken = request.getHeader(LEASE_HEADER);
    if (leaseToken == null || !LEASE_TOKEN.matcher(leaseToken).matches()) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "the lease token is required",
          List.of(new FieldError(LEASE_HEADER, "required")));
    }
    String boundary = SingleFilePart.boundary(request.getContentType());
    if (boundary == null) {
      throw new ApiProblemException(
          ProblemType.UNSUPPORTED_MEDIA_TYPE, "the body must be multipart/form-data");
    }
    if (request.getContentLengthLong() > ArtifactKind.SCREENSHOT.maxBytes() + MULTIPART_OVERHEAD) {
      throw new ApiProblemException(
          ProblemType.ARTIFACT_TOO_LARGE,
          "a snapshot is at most " + ArtifactKind.SCREENSHOT.maxBytes() + " bytes");
    }
    try {
      VisualCaptureService.Captured captured =
          captures.capture(
              attemptId,
              leaseToken,
              capture,
              () -> SingleFilePart.open(request.getInputStream(), boundary));
      VisualCaptureView view = VisualCaptureView.of(captured.comparison());
      return captured.created()
          ? ResponseEntity.created(URI.create("/api/v1/visual/comparisons/" + view.id())).body(view)
          : ResponseEntity.status(HttpStatus.OK).body(view);
    } catch (ArtifactRejectedException e) {
      throw new ApiProblemException(e.type(), e.getMessage());
    }
  }

  /** Strict: every parameter once, matching its pattern; anything else is refused. */
  private static VisualCaptureService.Capture capture(HttpServletRequest request) {
    List<FieldError> errors = new ArrayList<>();
    request
        .getParameterMap()
        .forEach((name, values) -> {
          if (!PARAMS.containsKey(name)) {
            errors.add(new FieldError(name, "unknown query parameter"));
          } else if (values.length != 1) {
            errors.add(new FieldError(name, "must be given once"));
          }
        });
    PARAMS.forEach((name, pattern) -> {
      String value = request.getParameter(name);
      if (value == null || value.length() > 64 || !pattern.matcher(value).matches()) {
        errors.add(new FieldError(name, "required, matching " + pattern.pattern()));
      }
    });
    if (!errors.isEmpty()) {
      errors.sort((a, b) -> a.field().compareTo(b.field()));
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED, "the snapshot upload query is invalid", errors);
    }
    return new VisualCaptureService.Capture(
        request.getParameter("caseKey"),
        request.getParameter("name"),
        request.getParameter("viewport"),
        request.getParameter("browserVersion"));
  }
}
