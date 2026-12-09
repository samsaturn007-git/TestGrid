import { afterEach, describe, expect, it } from 'vitest';
import { apiToken, authHeaders } from './auth.ts';

describe('apiToken', () => {
  afterEach(() => {
    document.head.querySelectorAll('meta[name="testgrid-api-token"]').forEach((m) => m.remove());
  });

  it('is null without the meta tag or with an empty one', () => {
    expect(apiToken()).toBeNull();
    expect(authHeaders()).toEqual({});
    const meta = document.createElement('meta');
    meta.name = 'testgrid-api-token';
    meta.content = '';
    document.head.append(meta);
    expect(apiToken()).toBeNull();
  });

  it('reads the token nginx wrote into the page', () => {
    const meta = document.createElement('meta');
    meta.name = 'testgrid-api-token';
    meta.content = 'local-dev-only-ui-token';
    document.head.append(meta);
    expect(authHeaders()).toEqual({ Authorization: 'Bearer local-dev-only-ui-token' });
  });
});
