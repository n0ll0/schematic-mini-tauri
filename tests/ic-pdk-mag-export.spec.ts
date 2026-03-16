import { expect, test } from "@playwright/test"

test("ic PDK selection remaps layer naming and exports Magic .mag", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  const pdkSelect = page.getByTestId("ic-pdk-select")
  await expect(pdkSelect).toBeVisible()
  await pdkSelect.selectOption("gf180mcuD")

  await expect(page.getByText(/Magic tech: gf180mcuD/i)).toBeVisible()

  const activeLayer = page.getByTestId("ic-active-layer")
  await activeLayer.selectOption("M1")
  await expect(activeLayer.locator("option:checked")).toContainText(/METAL1/i)

  await page.getByTestId("ic-preview-mag").click()
  const preview = page.getByTestId("ic-mag-preview")
  await expect(preview).toContainText("magic")
  await expect(preview).toContainText("tech gf180mcuD")
  await expect(preview).toContainText("<< METAL1 >>")

  const downloadPromise = page.waitForEvent("download")
  await page.getByTestId("ic-download-mag").click()
  const download = await downloadPromise
  expect(download.suggestedFilename()).toMatch(/_gf180mcuD\.mag$/i)
})
