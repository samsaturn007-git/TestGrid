package dev.testgrid.api.token;

import java.util.List;

/** {@code GET /api/v1/tokens}: newest first, at most 200. */
public record TokenList(List<TokenView> items) {}
