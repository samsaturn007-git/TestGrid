import { addToCart, expect, test } from './support/shop-test.ts';
import { captureSnapshot } from './support/visual.ts';

// visual-smoke (PRD-14): one screenshot per page, compared by the API with the approved baseline
// for (suite, case, snapshot, engine, viewport, fixture mode). Each case first asserts what makes
// the page complete, so a shot is never taken of a half-loaded page.

test(
  'catalog page matches its approved screenshot',
  { tag: '@visual-catalog' },
  async ({ page }, testInfo) => {
    await page.goto('/');
    await expect(page.getByTestId('product-card')).toHaveCount(6);
    await captureSnapshot(page, testInfo, 'catalog');
  },
);

test(
  'product page matches its approved screenshot',
  { tag: '@visual-product' },
  async ({ page }, testInfo) => {
    await page.goto('/products/aurora-desk-lamp');
    await expect(page.getByTestId('product-detail-name')).toHaveText('Aurora Desk Lamp');
    await expect(page.getByTestId('add-to-cart-button')).toBeEnabled();
    await captureSnapshot(page, testInfo, 'product');
  },
);

test(
  'checkout form matches its approved screenshot',
  { tag: '@visual-checkout' },
  async ({ page }, testInfo) => {
    await addToCart(page, 'nimbus-mug');
    await page.goto('/checkout');
    await expect(page.getByTestId('checkout-total')).toHaveText('$13.50');
    await expect(page.getByTestId('place-order-button')).toBeEnabled();
    await captureSnapshot(page, testInfo, 'checkout');
  },
);
