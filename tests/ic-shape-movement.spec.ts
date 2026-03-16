import { expect, test } from "@playwright/test"

async function pickClickableShapeId(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const shapes = Array.from(document.querySelectorAll<SVGRectElement>("[data-shape-id]"))
      .map((shape) => {
        const id = shape.dataset.shapeId ?? ""
        const rect = shape.getBoundingClientRect()
        const centerX = rect.left + rect.width / 2
        const centerY = rect.top + rect.height / 2
        const hit = document.elementFromPoint(centerX, centerY)
        const centerIsClickable = !!hit && (hit === shape || shape.contains(hit) || hit.closest(`[data-shape-id=\"${id}\"]`) === shape)

        return {
          id,
          centerIsClickable,
          area: rect.width * rect.height,
        }
      })
      .filter((entry) => entry.id.length > 0)

    if (shapes.length === 0) return null

    const clickable = shapes
      .filter((entry) => entry.centerIsClickable)
      .sort((a, b) => b.area - a.area)

    return clickable[0]?.id ?? shapes.sort((a, b) => b.area - a.area)[0].id
  })
}

test("ic square can be repositioned through geometry editor coordinates", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  await page.locator('[data-footprint-id="U1"]').click()
  await page.getByTestId("pcb-open-ic").click()
  await expect(page.getByText(/IC editor · U1/i).first()).toBeVisible()

  const shapeId = await pickClickableShapeId(page)
  expect(shapeId, "Expected at least one drawable IC shape").toBeTruthy()

  const shape = page.locator(`[data-shape-id="${shapeId}"]`).first()
  await expect(shape).toBeVisible()

  const beforeBox = await shape.boundingBox()
  expect(beforeBox, "Expected a visible shape bounding box").not.toBeNull()

  await shape.click()
  await expect
    .poll(async () => {
      return page.evaluate((targetId) => {
        const selected = document.querySelector<SVGRectElement>(`[data-shape-id=\"${targetId}\"]`)
        return selected?.dataset.selected === "true"
      }, shapeId)
    })
    .toBeTruthy()

  await expect(page.getByRole("button", { name: /Rotate shape 90°/i })).toBeVisible()

  const xInput = page.locator("label").filter({ hasText: /^X \(µm\)$/i }).locator("input").first()
  const yInput = page.locator("label").filter({ hasText: /^Y \(µm\)$/i }).locator("input").first()

  const currentXUm = Number.parseFloat(await xInput.inputValue())
  const currentYUm = Number.parseFloat(await yInput.inputValue())

  await xInput.fill(String(currentXUm + 40))
  await yInput.fill(String(currentYUm + 28))

  await expect.poll(async () => {
    const nextBox = await shape.boundingBox()
    if (!nextBox || !beforeBox) return 0
    return Math.hypot(nextBox.x - beforeBox.x, nextBox.y - beforeBox.y)
  }).toBeGreaterThan(1)
})
