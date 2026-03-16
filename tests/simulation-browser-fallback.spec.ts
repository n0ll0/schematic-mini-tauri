import { expect, test } from "@playwright/test"

test("simulation works in browser without tauri invoke crash", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const runTransientButton = page
    .locator("button")
    .filter({ hasText: /^Run transient \(Full design\)$/i })
    .first()

  await expect(runTransientButton).toBeVisible()
  await runTransientButton.click()

  await expect(page.getByText(/Last simulation trigger:\s*PCB/i)).toBeVisible()
  await expect(page.getByText(/pcb_n_1|vin/i).first()).toBeVisible()

  await expect(page.getByText(/analog_out/i)).toHaveCount(0)
  await expect(page.getByText(/digital_out/i)).toHaveCount(0)

  const invokeErrorText = page.getByText(/Simulation error:.*invoke/i)
  await expect(invokeErrorText).toHaveCount(0)

  await expect(page.getByText(/browser fallback|Tauri backend/i).first()).toBeVisible()
})