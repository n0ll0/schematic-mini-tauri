import { expect, test } from "@playwright/test"

test("floating UI toggle hides overlays but keeps editing workflow usable", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const toggleButton = page.getByTestId("toggle-floating-ui")
  await expect(toggleButton).toBeVisible()
  await expect(toggleButton).toHaveText(/Hide UI/i)

  await toggleButton.click()
  await expect(toggleButton).toHaveText(/Show UI/i)
  await expect(page.getByText(/Press H to show/i)).toBeVisible()

  await page.locator('[data-footprint-id="U1"]').dblclick()
  await expect(page.getByTestId("ic-die")).toBeVisible()
  await expect(toggleButton).toHaveText(/Show UI/i)

  await page.keyboard.press("h")
  await expect(toggleButton).toHaveText(/Hide UI/i)
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()
})
