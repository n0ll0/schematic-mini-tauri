import { expect, test } from "@playwright/test"

test("ic primitive helpers expose substrate/resistor/cap layers and place starter devices", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  const layerSelect = page.getByTestId("ic-active-layer")
  const layerValues = await layerSelect
    .locator("option")
    .evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))

  expect(layerValues).toEqual(expect.arrayContaining(["P_SUB", "N_SUB", "RES", "CAP"]))

  const beforeShapes = await page.locator("[data-shape-id]").count()

  await page.getByTestId("ic-primitive-nmos").click()
  await page.getByTestId("ic-primitive-pmos").click()
  await page.getByTestId("ic-primitive-resistor").click()
  await page.getByTestId("ic-primitive-capacitor").click()

  await expect.poll(async () => page.locator("[data-shape-id]").count()).toBeGreaterThan(beforeShapes + 10)

  const labelTexts = await page.evaluate(() => {
    return Array.from(document.querySelectorAll<HTMLElement>("div.absolute.cursor-move"))
      .map((el) => el.textContent?.trim() ?? "")
      .filter((text) => text.length > 0)
  })

  expect(labelTexts).toEqual(expect.arrayContaining(["NMOS", "PMOS", "RES", "CAP"]))
})
