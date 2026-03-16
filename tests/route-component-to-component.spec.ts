import { expect, test } from "@playwright/test"

type Point = { x: number; y: number }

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

test("can route from one component to another", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const routeButton = page.locator("button").filter({ hasText: /^route$/i }).first()
  await expect(routeButton).toBeVisible()
  await routeButton.click()

  await expect(page.getByText(/Pending route:\s*0 points/i)).toBeVisible()

  await clickFootprintById(page, "U1")
  await expect(page.getByText(/Pending route:\s*1 points/i)).toBeVisible()

  await clickFootprintById(page, "J1")
  await expect(page.getByText(/Pending route:\s*2 points/i)).toBeVisible()

  await page.keyboard.press("Enter")
  await expect(page.getByText(/Pending route:\s*0 points/i)).toBeVisible()

  const polylineCount = await page.evaluate(() => document.querySelectorAll("svg polyline").length)
  expect(polylineCount).toBeGreaterThan(0)
})
