import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { projectId } from './support.ts';

// PRD-09 CLOUD-001 / AC-1 on the real stack (not mocked), which runs without BrowserStack
// credentials: local mode works (the other specs), the cloud option is disabled with its reason,
// and the API refuses a BROWSERSTACK target with 422.

test.describe('cloud without credentials (PRD-09 CLOUD-001)', () => {
  test('the new-run dialog lists the cloud profiles disabled, saying why', async ({
    page,
    request,
  }) => {
    const capabilities = (await (await request.get('/api/v1/capabilities')).json()) as {
      browserstack: { available: boolean; reason: string; profiles: { displayName: string }[] };
    };
    expect(capabilities.browserstack.available).toBe(false);
    expect(capabilities.browserstack.profiles.length).toBeGreaterThan(0);

    await page.goto('/');
    await page.getByRole('button', { name: 'New run' }).click();
    const dialog = page.getByRole('dialog', { name: 'New run' });
    const group = dialog.getByRole('group', { name: /Cloud profiles/ });
    await expect(group).toBeVisible();
    for (const profile of capabilities.browserstack.profiles) {
      await expect(
        group.getByRole('checkbox', {
          name: new RegExp(profile.displayName.replace(/[()]/g, '\\$&')),
        }),
      ).toBeDisabled();
    }
    await expect(group.getByText(capabilities.browserstack.reason)).toBeVisible();
    await expect(dialog.getByRole('checkbox', { name: 'chromium', exact: true })).toBeEnabled();

    const axe = await new AxeBuilder({ page })
      .include('dialog')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
      [],
    );
  });

  test('the API refuses a BROWSERSTACK target with 422 executor-unavailable', async ({
    request,
  }) => {
    const project = await projectId(request);
    const response = await request.post(`/api/v1/projects/${project}/runs`, {
      data: {
        suiteKey: 'checkout-smoke',
        targets: [{ executor: 'BROWSERSTACK', profileKey: 'bs-win11-chrome-latest' }],
        trigger: 'MANUAL',
        idempotencyKey: `e2e-cloud-${crypto.randomUUID()}`,
      },
    });
    expect(response.status()).toBe(422);
    const body = (await response.json()) as { type: string; detail: string };
    expect(body.type).toBe('https://testgrid.local/problems/executor-unavailable');
    expect(body.detail).toMatch(/BrowserStack/);
  });
});
