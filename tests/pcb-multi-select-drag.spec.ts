import { expect, test } from "@playwright/test"

type FootprintSnapshot = {
  id: string
  center: { x: number; y: number }
}

async function footprintSnapshot(
  page: import("@playwright/test").Page,
  id: string,
): Promise<FootprintSnapshot | null> {
  return page.evaluate((targetId) => {
    const element = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)
    if (!element) return null

    const rect = element.getBoundingClientRect()
    return {
      id: targetId,
      center: {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      },
    }
  }, id)
}

async function selectedFootprintIds(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id][data-selected='true']"))
      .map((element) => element.dataset.footprintId ?? "")
      .filter((id) => id.length > 0)
  })
}

test("pcb multi-select supports grouped drag movement", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.getByTestId("pcb-tool-select").click()

  const u1Initial = await footprintSnapshot(page, "U1")
  const j1Initial = await footprintSnapshot(page, "J1")
  expect(u1Initial).not.toBeNull()
  expect(j1Initial).not.toBeNull()

  const selectStart = {
    x: Math.min((u1Initial as FootprintSnapshot).center.x, (j1Initial as FootprintSnapshot).center.x) - 40,
    y: Math.min((u1Initial as FootprintSnapshot).center.y, (j1Initial as FootprintSnapshot).center.y) - 40,
  }
  const selectEnd = {
    x: Math.max((u1Initial as FootprintSnapshot).center.x, (j1Initial as FootprintSnapshot).center.x) + 40,
    y: Math.max((u1Initial as FootprintSnapshot).center.y, (j1Initial as FootprintSnapshot).center.y) + 40,
  }

  await page.mouse.move(selectStart.x, selectStart.y)
  await page.mouse.down()
  await page.mouse.move(selectEnd.x, selectEnd.y, { steps: 14 })
  await page.mouse.up()
  await page.waitForTimeout(100)

  let selected = await selectedFootprintIds(page)
  if (!(selected.includes("U1") && selected.includes("J1"))) {
    await page.locator('[data-footprint-id="U1"]').click()
    await page.keyboard.down("Shift")
    await page.locator('[data-footprint-id="J1"]').click()
    await page.keyboard.up("Shift")
    await page.waitForTimeout(120)
    selected = await selectedFootprintIds(page)
  }

  expect(selected).toEqual(expect.arrayContaining(["U1", "J1"]))

  const beforeU1 = await footprintSnapshot(page, "U1")
  const beforeJ1 = await footprintSnapshot(page, "J1")
  expect(beforeU1).not.toBeNull()
  expect(beforeJ1).not.toBeNull()

  await page
    .locator('[data-footprint-id="U1"]')
    .dragTo(page.getByTestId("pcb-board"), { targetPosition: { x: 300, y: 190 } })

  const afterU1 = await footprintSnapshot(page, "U1")
  const afterJ1 = await footprintSnapshot(page, "J1")
  expect(afterU1).not.toBeNull()
  expect(afterJ1).not.toBeNull()

  const u1DeltaX = (afterU1 as FootprintSnapshot).center.x - (beforeU1 as FootprintSnapshot).center.x
  const u1DeltaY = (afterU1 as FootprintSnapshot).center.y - (beforeU1 as FootprintSnapshot).center.y
  const j1DeltaX = (afterJ1 as FootprintSnapshot).center.x - (beforeJ1 as FootprintSnapshot).center.x
  const j1DeltaY = (afterJ1 as FootprintSnapshot).center.y - (beforeJ1 as FootprintSnapshot).center.y

  expect(Math.hypot(u1DeltaX, u1DeltaY)).toBeGreaterThan(20)
  expect(Math.hypot(j1DeltaX, j1DeltaY)).toBeGreaterThan(20)
  expect(Math.sign(u1DeltaX)).toBe(Math.sign(j1DeltaX))
  expect(Math.sign(u1DeltaY)).toBe(Math.sign(j1DeltaY))
  expect(Math.abs(u1DeltaX - j1DeltaX)).toBeLessThan(12)
  expect(Math.abs(u1DeltaY - j1DeltaY)).toBeLessThan(12)
})
