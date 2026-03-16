import { expect, test } from "@playwright/test"

type Point = { x: number; y: number }

type FootprintPinSnapshot = {
  pinCount: number
  namedPinNorm: { xNorm: number; yNorm: number } | null
}

async function clickFootprintById(page: import("@playwright/test").Page, id: string) {
  const point = await page.evaluate((targetId) => {
    const match = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)

    if (!match) return null

    const rect = match.getBoundingClientRect()
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
  }, id)

  expect(point, `Could not find footprint with id ${id}`).not.toBeNull()
  const { x, y } = point as Point
  await page.mouse.click(x, y)
}

async function readFootprintPinSnapshot(
  page: import("@playwright/test").Page,
  id: string,
  pinName: string,
): Promise<FootprintPinSnapshot | null> {
  return page.evaluate(({ targetId, targetPinName }) => {
    const match = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)

    if (!match) return null

    const pinElements = Array.from(match.querySelectorAll<HTMLElement>("[data-pin-name]"))
    const namedPin = pinElements.find((el) => el.dataset.pinName === targetPinName)
    const xNorm = namedPin?.dataset.pinXnorm
    const yNorm = namedPin?.dataset.pinYnorm

    return {
      pinCount: pinElements.length,
      namedPinNorm:
        typeof xNorm === "string" && typeof yNorm === "string"
          ? { xNorm: Number(xNorm), yNorm: Number(yNorm) }
          : null,
    }
  }, { targetId: id, targetPinName: pinName })
}

test("ic pin edits propagate to PCB placements", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const selectButton = page.locator("button").filter({ hasText: /^select$/i }).first()
  await expect(selectButton).toBeVisible()
  await selectButton.click()

  const u1Footprint = page.locator('[data-footprint-id="U1"]')
  await expect(u1Footprint).toBeVisible()
  await u1Footprint.dblclick()

  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()
  await expect(page.getByText(/Footprint pins \(8\)/i)).toBeVisible()

  const pin1Button = page.locator("button").filter({ hasText: /^PIN 1$/i }).first()
  await expect(pin1Button).toBeVisible()
  await pin1Button.click()

  const pinNameInput = page.getByLabel("Name").first()
  await expect(pinNameInput).toBeVisible()
  await pinNameInput.fill("VIN_A")
  await expect(page.locator("button").filter({ hasText: /^PIN VIN_A$/i }).first()).toBeVisible()

  const pinXInput = page.getByLabel("X (µm)").first()
  await expect(pinXInput).toBeVisible()
  await pinXInput.fill("120")

  const connectPinButton = page.locator("button").filter({ hasText: /^Connect pin$/i }).first()
  await expect(connectPinButton).toBeVisible()
  await connectPinButton.click()

  const canvasPinLabelCount = await page.evaluate((nodeName) => {
    return Array.from(document.querySelectorAll("div.absolute.cursor-move")).filter(
      (el) => el.textContent?.trim() === nodeName,
    ).length
  }, "U1_PIN_VIN_A")

  expect(canvasPinLabelCount).toBeGreaterThan(0)

  const pin8Button = page.locator("button").filter({ hasText: /^PIN 8$/i }).first()
  await expect(pin8Button).toBeVisible()
  await pin8Button.click()

  const deletePinButton = page.locator("button").filter({ hasText: /^Delete pin$/i }).first()
  await expect(deletePinButton).toBeVisible()
  await deletePinButton.click()

  await expect(page.getByText(/Footprint pins \(7\)/i)).toBeVisible()

  const addPinButton = page.locator("button").filter({ hasText: /^Add pin$/i }).first()
  await expect(addPinButton).toBeVisible()
  await addPinButton.click()

  await expect(page.getByText(/Footprint pins \(8\)/i)).toBeVisible()

  await page.locator("button").filter({ hasText: /^Back to PCB editor$/i }).first().click()
  await expect(page.getByText(/PCB editor/i).first()).toBeVisible()

  const snapshot = await readFootprintPinSnapshot(page, "U1", "VIN_A")
  expect(snapshot).not.toBeNull()
  expect(snapshot?.pinCount).toBe(8)
  expect(snapshot?.namedPinNorm).not.toBeNull()

  const xNorm = snapshot?.namedPinNorm?.xNorm ?? 0
  expect(Math.abs(xNorm - 0.4)).toBeLessThan(0.06)
})
