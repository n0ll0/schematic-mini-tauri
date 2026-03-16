import { expect, test } from "@playwright/test"

type Point = { x: number; y: number }

function normalizeRotationDeg(rotationDeg: number) {
  const normalized = rotationDeg % 360
  return normalized < 0 ? normalized + 360 : normalized
}

function rotationDeltaDeg(from: number, to: number) {
  const diff = Math.abs(normalizeRotationDeg(to) - normalizeRotationDeg(from))
  return Math.min(diff, 360 - diff)
}

async function listFootprintIds(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id]"))
      .map((element) => element.dataset.footprintId ?? "")
      .filter((id) => id.length > 0)
  })
}

async function getFootprintCenter(page: import("@playwright/test").Page, id: string): Promise<Point | null> {
  return page.evaluate((targetId) => {
    const element = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)
    if (!element) return null

    const rect = element.getBoundingClientRect()
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    }
  }, id)
}

async function getFootprintRotationDeg(page: import("@playwright/test").Page, id: string): Promise<number | null> {
  return page.evaluate((targetId) => {
    const element = document.querySelector<HTMLElement>(`[data-footprint-id="${targetId}"]`)
    if (!element) return null

    const match = /rotate\((-?\d+(?:\.\d+)?)deg\)/.exec(element.style.transform ?? "")
    if (!match) return 0

    const parsed = Number.parseFloat(match[1])
    return Number.isFinite(parsed) ? parsed : 0
  }, id)
}

async function boardPoint(
  page: import("@playwright/test").Page,
): Promise<Point> {
  const point = await page.evaluate(() => {
    const board = document.querySelector<HTMLElement>('[data-testid="pcb-board"]')
    if (!board) return null

    const rect = board.getBoundingClientRect()

    const footprintRects = Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id]")).map((element) =>
      element.getBoundingClientRect(),
    )

    const candidates: Array<{ xFraction: number; yFraction: number }> = [
      { xFraction: 0.86, yFraction: 0.82 },
      { xFraction: 0.78, yFraction: 0.74 },
      { xFraction: 0.64, yFraction: 0.88 },
      { xFraction: 0.9, yFraction: 0.56 },
      { xFraction: 0.5, yFraction: 0.9 },
    ]

    for (const candidate of candidates) {
      const x = rect.left + rect.width * candidate.xFraction
      const y = rect.top + rect.height * candidate.yFraction
      const hit = document.elementFromPoint(x, y)
      const insideBoard = !!hit && board.contains(hit)

      const overlapsFootprint = footprintRects.some(
        (footprintRect) =>
          x >= footprintRect.left - 2 &&
          x <= footprintRect.right + 2 &&
          y >= footprintRect.top - 2 &&
          y <= footprintRect.bottom + 2,
      )

      if (insideBoard && !overlapsFootprint) {
        return { x, y }
      }
    }

    return {
      x: rect.left + rect.width * 0.85,
      y: rect.top + rect.height * 0.85,
    }
  })

  if (!point) {
    throw new Error("Could not locate PCB board canvas")
  }

  return point
}

async function candidateBoardPoints(page: import("@playwright/test").Page): Promise<Point[]> {
  const points = await page.evaluate(() => {
    const board = document.querySelector<HTMLElement>('[data-testid="pcb-board"]')
    if (!board) return []

    const rect = board.getBoundingClientRect()

    const footprintRects = Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id]"))
      .map((element) => element.getBoundingClientRect())

    const candidates: Array<{ xFraction: number; yFraction: number }> = [
      { xFraction: 0.86, yFraction: 0.82 },
      { xFraction: 0.78, yFraction: 0.74 },
      { xFraction: 0.64, yFraction: 0.88 },
      { xFraction: 0.9, yFraction: 0.56 },
      { xFraction: 0.5, yFraction: 0.9 },
      { xFraction: 0.84, yFraction: 0.38 },
      { xFraction: 0.72, yFraction: 0.62 },
    ]

    const safe = candidates
      .map((candidate) => ({
        x: rect.left + rect.width * candidate.xFraction,
        y: rect.top + rect.height * candidate.yFraction,
      }))
      .filter((point) => {
        const hit = document.elementFromPoint(point.x, point.y)
        const insideBoard = !!hit && board.contains(hit)
        const overlapsFootprint = footprintRects.some(
          (footprintRect) =>
            point.x >= footprintRect.left - 2 &&
            point.x <= footprintRect.right + 2 &&
            point.y >= footprintRect.top - 2 &&
            point.y <= footprintRect.bottom + 2,
        )

        return insideBoard && !overlapsFootprint
      })

    if (safe.length > 0) return safe

    return [{ x: rect.left + rect.width * 0.85, y: rect.top + rect.height * 0.85 }]
  })

  return points
}

async function placeComponentUsingFootprintTool(page: import("@playwright/test").Page, initialCount: number) {
  await page.getByTestId("pcb-tool-footprint").click()
  const points = await candidateBoardPoints(page)

  for (const point of points) {
    await page.mouse.click(point.x, point.y)
    const nextCount = (await listFootprintIds(page)).length
    if (nextCount > initialCount) {
      return
    }
  }

  const fallbackPoint = points[0] ?? (await boardPoint(page))
  const board = page.getByTestId("pcb-board")
  await board.dispatchEvent("contextmenu", {
    bubbles: true,
    cancelable: true,
    button: 2,
    clientX: fallbackPoint.x,
    clientY: fallbackPoint.y,
  })

  const placeComponentButton = page.locator("button").filter({ hasText: /^Place component here$/i }).first()
  await expect(placeComponentButton).toBeVisible()
  await placeComponentButton.click()

  const afterFallbackCount = (await listFootprintIds(page)).length
  if (afterFallbackCount > initialCount) {
    return
  }

  throw new Error("Could not place PCB component using footprint tool")
}

test("pcb editing: place, rotate, delete component", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const initialIds = await listFootprintIds(page)
  await placeComponentUsingFootprintTool(page, initialIds.length)

  await expect.poll(async () => (await listFootprintIds(page)).length).toBe(initialIds.length + 1)

  const updatedIds = await listFootprintIds(page)
  const insertedId = updatedIds.find((id) => !initialIds.includes(id))
  expect(insertedId, "Expected a newly inserted footprint ID").toBeTruthy()

  await page.getByTestId("pcb-tool-select").click()

  const insertedCenter = await getFootprintCenter(page, insertedId as string)
  expect(insertedCenter, "Could not find inserted footprint center").not.toBeNull()

  await page.mouse.click((insertedCenter as Point).x, (insertedCenter as Point).y)

  const beforeMoveCenter = await getFootprintCenter(page, insertedId as string)
  expect(beforeMoveCenter).not.toBeNull()

  const insertedFootprint = page.locator(`[data-footprint-id="${insertedId}"]`).first()
  await expect(insertedFootprint).toBeVisible()
  await insertedFootprint.dragTo(page.getByTestId("pcb-board"), {
    targetPosition: { x: 260, y: 190 },
    force: true,
  })

  const afterMoveCenter = await getFootprintCenter(page, insertedId as string)
  expect(afterMoveCenter).not.toBeNull()

  await page.mouse.click((afterMoveCenter as Point).x, (afterMoveCenter as Point).y)

  const beforeRotation = await getFootprintRotationDeg(page, insertedId as string)
  expect(beforeRotation).not.toBeNull()

  await page.keyboard.press("]")

  const afterRightRotation = await getFootprintRotationDeg(page, insertedId as string)
  expect(afterRightRotation).not.toBeNull()
  expect(rotationDeltaDeg(beforeRotation as number, afterRightRotation as number)).toBeGreaterThan(80)

  await page.keyboard.press("[")

  const afterLeftRotation = await getFootprintRotationDeg(page, insertedId as string)
  expect(afterLeftRotation).not.toBeNull()
  expect(rotationDeltaDeg(beforeRotation as number, afterLeftRotation as number)).toBeLessThan(1)

  await page.keyboard.press("Delete")
  await expect.poll(async () => (await listFootprintIds(page)).includes(insertedId as string)).toBeFalsy()
})
