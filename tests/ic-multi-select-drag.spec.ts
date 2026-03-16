import { expect, test } from "@playwright/test"

type ShapeSnapshot = {
  id: string
  center: { x: number; y: number }
}

async function shapeSnapshots(page: import("@playwright/test").Page): Promise<ShapeSnapshot[]> {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<SVGRectElement>("rect[data-shape-id]"))
      .map((shape) => {
        const rect = shape.getBoundingClientRect()
        const id = shape.dataset.shapeId ?? ""
        if (!id) return null

        return {
          id,
          center: {
            x: rect.left + rect.width / 2,
            y: rect.top + rect.height / 2,
          },
        }
      })
      .filter((entry): entry is ShapeSnapshot => entry !== null)
  })
}

async function shapeSnapshotById(page: import("@playwright/test").Page, id: string) {
  const all = await shapeSnapshots(page)
  return all.find((shape) => shape.id === id) ?? null
}

async function selectedShapeIds(page: import("@playwright/test").Page): Promise<string[]> {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<SVGRectElement>("rect[data-shape-id][data-selected='true']"))
      .map((shape) => shape.dataset.shapeId ?? "")
      .filter((id) => id.length > 0)
  })
}

test("ic multi-select supports grouped shape drag movement", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  await page.getByTestId("ic-tool-select").click()

  const initialShapes = await shapeSnapshots(page)
  expect(initialShapes.length).toBeGreaterThanOrEqual(2)

  const source = initialShapes[initialShapes.length - 1]
  const companion = initialShapes[0]

  await page.locator(`[data-shape-id="${source.id}"]`).click({ force: true })
  await page.keyboard.down("Shift")
  await page.locator(`[data-shape-id="${companion.id}"]`).click({ force: true })
  await page.keyboard.up("Shift")

  await page.waitForTimeout(120)

  let selected = await selectedShapeIds(page)
  if (selected.length < 2) {
    const minX = Math.min(source.center.x, companion.center.x) - 40
    const minY = Math.min(source.center.y, companion.center.y) - 40
    const maxX = Math.max(source.center.x, companion.center.x) + 40
    const maxY = Math.max(source.center.y, companion.center.y) + 40

    await page.mouse.move(minX, minY)
    await page.mouse.down()
    await page.mouse.move(maxX, maxY, { steps: 14 })
    await page.mouse.up()
    await page.waitForTimeout(100)

    selected = await selectedShapeIds(page)
  }

  expect(selected.length).toBeGreaterThanOrEqual(2)
  expect(selected).toContain(source.id)
  const companionSelectedId = selected.find((id) => id !== source.id)
  expect(companionSelectedId).toBeTruthy()

  const beforeFirst = await shapeSnapshotById(page, source.id)
  const beforeSecond = await shapeSnapshotById(page, companionSelectedId as string)
  expect(beforeFirst).not.toBeNull()
  expect(beforeSecond).not.toBeNull()

  await page.mouse.move((beforeFirst as ShapeSnapshot).center.x, (beforeFirst as ShapeSnapshot).center.y)
  await page.mouse.down()
  await page.mouse.move((beforeFirst as ShapeSnapshot).center.x + 110, (beforeFirst as ShapeSnapshot).center.y + 75, {
    steps: 20,
  })
  await page.mouse.up()

  const afterFirst = await shapeSnapshotById(page, source.id)
  const afterSecond = await shapeSnapshotById(page, companionSelectedId as string)
  expect(afterFirst).not.toBeNull()
  expect(afterSecond).not.toBeNull()

  const firstDeltaX = (afterFirst as ShapeSnapshot).center.x - (beforeFirst as ShapeSnapshot).center.x
  const firstDeltaY = (afterFirst as ShapeSnapshot).center.y - (beforeFirst as ShapeSnapshot).center.y
  const secondDeltaX = (afterSecond as ShapeSnapshot).center.x - (beforeSecond as ShapeSnapshot).center.x
  const secondDeltaY = (afterSecond as ShapeSnapshot).center.y - (beforeSecond as ShapeSnapshot).center.y

  expect(Math.hypot(firstDeltaX, firstDeltaY)).toBeGreaterThan(8)
  expect(Math.hypot(secondDeltaX, secondDeltaY)).toBeGreaterThan(8)
  expect(Math.abs(firstDeltaX - secondDeltaX)).toBeLessThan(6)
  expect(Math.abs(firstDeltaY - secondDeltaY)).toBeLessThan(6)
})
