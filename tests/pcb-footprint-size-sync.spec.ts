import { expect, test } from "@playwright/test"

type BodySize = {
  widthMm: number
  heightMm: number
}

async function getFootprintBodySizeMm(
  page: import("@playwright/test").Page,
  footprintId: string,
): Promise<BodySize | null> {
  return page.evaluate((targetFootprintId) => {
    const element = document.querySelector<HTMLElement>(`[data-footprint-id="${targetFootprintId}"]`)
    if (!element) return null

    const width = Number.parseFloat(element.dataset.bodyWidthMm ?? "")
    const height = Number.parseFloat(element.dataset.bodyHeightMm ?? "")

    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      return null
    }

    return {
      widthMm: width,
      heightMm: height,
    }
  }, footprintId)
}

test("pcb footprint body size follows IC area dimensions", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const before = await getFootprintBodySizeMm(page, "U1")
  expect(before, "Expected U1 footprint body size data attributes").not.toBeNull()

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  await page.getByTestId("ic-area-width").fill("500")
  await page.getByTestId("ic-area-height").fill("200")

  await page.getByRole("button", { name: /Back to PCB editor/i }).click()

  await expect.poll(async () => (await getFootprintBodySizeMm(page, "U1"))?.widthMm ?? 0).toBeGreaterThan(9.8)
  await expect.poll(async () => (await getFootprintBodySizeMm(page, "U1"))?.heightMm ?? 0).toBeGreaterThan(3.8)

  const after = await getFootprintBodySizeMm(page, "U1")
  expect(after).not.toBeNull()

  expect((after as BodySize).widthMm).toBeCloseTo(10, 1)
  expect((after as BodySize).heightMm).toBeCloseTo(4, 1)
  expect((after as BodySize).widthMm / (after as BodySize).heightMm).toBeCloseTo(2.5, 1)

  expect((after as BodySize).widthMm).not.toBeCloseTo((before as BodySize).widthMm, 3)
  expect((after as BodySize).heightMm).not.toBeCloseTo((before as BodySize).heightMm, 3)
})
