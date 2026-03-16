import { expect, test } from "@playwright/test"

async function listFootprintIds(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id]"))
      .map((el) => el.dataset.footprintId ?? "")
      .filter((id) => id.length > 0)
  })
}

async function selectedFootprintIds(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id][data-selected='true']"))
      .map((el) => el.dataset.footprintId ?? "")
      .filter((id) => id.length > 0)
  })
}

async function pickClickableFootprintId(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const footprints = Array.from(document.querySelectorAll<HTMLElement>("[data-footprint-id]"))
      .map((element) => {
        const id = element.dataset.footprintId ?? ""
        const rect = element.getBoundingClientRect()
        const centerX = rect.left + rect.width / 2
        const centerY = rect.top + rect.height / 2
        const hit = document.elementFromPoint(centerX, centerY)
        const centerIsClickable = !!hit && (hit === element || element.contains(hit) || hit.closest(`[data-footprint-id="${id}"]`) === element)

        return {
          id,
          centerX,
          centerIsClickable,
        }
      })
      .filter((entry) => entry.id.length > 0)

    if (footprints.length === 0) return null

    const clickable = footprints
      .filter((entry) => entry.centerIsClickable)
      .sort((a, b) => b.centerX - a.centerX)

    return clickable[0]?.id ?? footprints.sort((a, b) => b.centerX - a.centerX)[0].id
  })
}

async function clickFootprintById(page: import("@playwright/test").Page, id: string) {
  const footprint = page.locator(`[data-footprint-id="${id}"]`).first()
  await expect(footprint, `Could not find footprint with id ${id}`).toBeVisible()
  await footprint.click()
}

test("can delete selected pcb component with Delete key", async ({ page }) => {
  await page.goto("http://127.0.0.1:4173/")

  const selectButton = page.getByTestId("pcb-tool-select")
  await expect(selectButton).toBeVisible()
  await selectButton.click()

  const initialIds = await listFootprintIds(page)
  expect(initialIds.length).toBeGreaterThan(0)
  const targetId = (await pickClickableFootprintId(page)) ?? initialIds[initialIds.length - 1]

  await clickFootprintById(page, targetId)
  await expect
    .poll(async () => (await selectedFootprintIds(page)).includes(targetId))
    .toBeTruthy()

  await page.keyboard.press("Delete")

  await expect.poll(async () => (await listFootprintIds(page)).includes(targetId)).toBeFalsy()
})