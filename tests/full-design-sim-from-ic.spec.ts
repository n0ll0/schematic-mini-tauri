import { expect, test } from "@playwright/test"

test("ic trigger runs unified full-design simulation", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.locator("button").filter({ hasText: /^Open IC internals$/i }).first().click()

  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  const runTransientButton = page
    .locator("button")
    .filter({ hasText: /^Run transient \(Full design\)$/i })
    .first()

  await expect(runTransientButton).toBeVisible()
  await runTransientButton.click()

  await expect(page.getByText(/Last simulation trigger:\s*IC/i)).toBeVisible()
  await expect(page.getByText(/Unified full-design simulation/i).first()).toBeVisible()
  await expect(page.getByText(/pcb_n_/i).first()).toBeVisible()
})
