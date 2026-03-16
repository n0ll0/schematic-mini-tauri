import { expect, test } from "@playwright/test"

test("zoom controls are continuous and IC zoom reaches nanometer scale", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await expect(page.locator('input[type="range"][min="35"][max="250"]')).toHaveCount(0)
  await expect(page.getByTestId("pcb-zoom-readout")).toContainText("0.5 cm")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  await expect(page.locator('input[type="range"][min="35"][max="1200"]')).toHaveCount(0)

  const readout = page.getByTestId("ic-zoom-readout")
  await expect(readout).toBeVisible()

  const beforeWheel = await readout.innerText()
  await page.getByTestId("ic-die").hover()
  await page.keyboard.down("Control")
  await page.mouse.wheel(0, -500)
  await page.keyboard.up("Control")

  await expect.poll(async () => readout.innerText()).not.toBe(beforeWheel)

  const zoomInButton = page.getByRole("button", { name: /^Zoom \+$/ }).first()
  for (let i = 0; i < 30; i += 1) {
    await zoomInButton.click()
  }

  await expect.poll(async () => readout.innerText()).toMatch(/0\.5 cm ≈ .*nm/i)
})
