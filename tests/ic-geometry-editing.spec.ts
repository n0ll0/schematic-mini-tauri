import { expect, test } from "@playwright/test"

type DieSize = {
  widthPx: number
  heightPx: number
}

async function getDieSize(page: import("@playwright/test").Page): Promise<DieSize | null> {
  return page.evaluate(() => {
    const die = document.querySelector<HTMLElement>('[data-testid="ic-die"]')
    if (!die) return null

    const rect = die.getBoundingClientRect()
    return {
      widthPx: rect.width,
      heightPx: rect.height,
    }
  })
}

test("ic geometry editing: area resize updates die dimensions", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  const before = await getDieSize(page)
  expect(before, "Expected IC die element to be present").not.toBeNull()

  await page.getByTestId("ic-area-width").fill("420")
  await page.getByTestId("ic-area-height").fill("180")

  await expect.poll(async () => (await getDieSize(page))?.widthPx ?? 0).toBeGreaterThan((before as DieSize).widthPx)

  const after = await getDieSize(page)
  expect(after).not.toBeNull()
  expect((after as DieSize).widthPx / (after as DieSize).heightPx).toBeCloseTo(420 / 180, 1)
})
