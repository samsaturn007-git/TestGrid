package dev.testgrid.api.token;

import io.swagger.v3.oas.annotations.media.Schema;

/** {@code 201} from {@code POST /tokens}: the only time the token itself is ever shown. */
@Schema(name = "CreatedApiToken")
public record CreatedToken(TokenView token, String secret) {}
