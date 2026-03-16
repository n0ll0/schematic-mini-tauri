import { expect, test } from "@playwright/test"

type FootprintLayout = {
  centerXpx: number
  centerYpx: number
  rotationDeg: number
}

function normalizeRotationDeg(rotationDeg: number) {
  const normalized = rotationDeg % 360
  return normalized < 0 ? normalized + 360 : normalized
}

function circularDistanceDeg(a: number, b: number) {
  const na = normalizeRotationDeg(a)
  const nb = normalizeRotationDeg(b)
  const diff = Math.abs(na - nb)
  return Math.min(diff, 360 - diff)
}

async function footprintLayout(page: import("@playwright/test").Page, id: string): Promise<FootprintLayout | null> {
  return page.evaluate((targetId) => {
    const match = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)

    if (!match) return null

    const styleLeft = Number.parseFloat(match.style.left)
    const styleTop = Number.parseFloat(match.style.top)
    const styleWidth = Number.parseFloat(match.style.width)
    const styleHeight = Number.parseFloat(match.style.height)
    const rotationMatch = /rotate\((-?\d+(?:\.\d+)?)deg\)/.exec(match.style.transform ?? "")
    const rotationDeg = rotationMatch ? Number.parseFloat(rotationMatch[1]) : 0

    const leftPx = Number.isFinite(styleLeft) ? styleLeft : 0
    const topPx = Number.isFinite(styleTop) ? styleTop : 0
    const widthPx = Number.isFinite(styleWidth) ? styleWidth : 0
    const heightPx = Number.isFinite(styleHeight) ? styleHeight : 0

    return {
      centerXpx: leftPx + widthPx / 2,
      centerYpx: topPx + heightPx / 2,
      rotationDeg: Number.isFinite(rotationDeg) ? rotationDeg : 0,
    }
  }, id)
}

test("pcb layout persists after opening and closing IC editor", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const selectButton = page.locator("button").filter({ hasText: /^select$/i }).first()
  await expect(selectButton).toBeVisible()
  await selectButton.click()

  const before = await footprintLayout(page, "U1")
  expect(before, "Could not find U1 footprint before edit").not.toBeNull()

  await page.locator('[data-footprint-id="U1"]').click()

  const rotatePlusButton = page.locator("button").filter({ hasText: /^\+90$/i }).first()
  await expect(rotatePlusButton).toBeVisible()
  await rotatePlusButton.click()

  const rotated = await footprintLayout(page, "U1")
  expect(rotated, "Could not find U1 footprint after rotation").not.toBeNull()

  const beforeRotation = normalizeRotationDeg((before as FootprintLayout).rotationDeg)
  const rotatedRotation = normalizeRotationDeg((rotated as FootprintLayout).rotationDeg)
  const rotatedDelta = normalizeRotationDeg(rotatedRotation - beforeRotation)
  expect(
    Math.min(Math.abs(rotatedDelta - 90), Math.abs(rotatedDelta - 270)),
    "Expected a 90° rotation step",
  )
    .toBeLessThan(1)

  await page.locator("button").filter({ hasText: /^Open IC internals$/i }).first().click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  await page.locator("button").filter({ hasText: /^Back to PCB editor$/i }).first().click()
  await expect(page.getByText(/PCB editor/i).first()).toBeVisible()

  const afterReturn = await footprintLayout(page, "U1")
  expect(afterReturn, "Could not find U1 footprint after returning from IC editor").not.toBeNull()

  const afterLayout = afterReturn as FootprintLayout
  const rotatedLayout = rotated as FootprintLayout
  const persistedDistancePx = Math.hypot(
    afterLayout.centerXpx - rotatedLayout.centerXpx,
    afterLayout.centerYpx - rotatedLayout.centerYpx,
  )
  const persistedRotationErrorDeg = circularDistanceDeg(afterLayout.rotationDeg, rotatedLayout.rotationDeg)

  expect(persistedDistancePx).toBeLessThan(1)
  expect(persistedRotationErrorDeg).toBeLessThan(0.1)
})
