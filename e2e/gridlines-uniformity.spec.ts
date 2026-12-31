import { test, expect } from '@playwright/test'
import path from 'path'

if (process.env.PW_CHANNEL) {
    test.use({ channel: process.env.PW_CHANNEL as any })
}

test.use({ viewport: { width: 1440, height: 900 } })

const FIXTURE = path.join(
    process.cwd(),
    'e2e/fixtures/24369-UMC-01SI-ZZ-DR-A-0611-C01-Site_Plan.pdf',
)

test('Gridlines render with uniform 1px line thickness and consistent alpha at fractional scale', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('upload-canvas-username', 'Grid test'))
    await page.route('**/projects**', async (route) => {
        const method = route.request().method()
        if (method === 'GET') return route.fulfill({ json: [] })
        if (method === 'POST') {
            return route.fulfill({
                json: {
                    id: 'proj-grid-test',
                    name: 'Grid Test',
                    floors: [{ id: 'floor-0', floor_number: 0, name: 'Fire Floor' }],
                },
            })
        }
        return route.fulfill({ json: {} })
    })

    await page.goto('/')
    const newProject = page.getByRole('button', { name: '+ New Project' })
    await expect(newProject).toBeVisible({ timeout: 30000 })
    await newProject.click()
    await page.getByPlaceholder('Project name').fill('Grid Test')
    await page.getByRole('button', { name: 'Create', exact: true }).click()

    const fileInput = page.locator('input#image[type=file], input[type=file][accept=".pdf"]').first()
    await expect(fileInput).toBeAttached({ timeout: 15000 })
    await fileInput.setInputFiles(FIXTURE)

    const enterBtn = page.getByRole('button', { name: 'Enter', exact: true })
    if (await enterBtn.isVisible({ timeout: 4000 }).catch(() => false)) {
        await enterBtn.click()
    }

    await page.waitForFunction(() => Boolean((window as any).__useStore || (window as any).__store), null, { timeout: 30000 })
    await page.keyboard.press('Escape')
    await expect(page.locator('canvas.z-10')).toBeVisible({ timeout: 30000 })

    // Apply fractional scale like real-world PDF calibration (e.g. 6.83 px per 0.1m cell)
    await page.evaluate(() => {
        const s = (window as any).__useStore || (window as any).__store
        s.setState({ pixelsPerMesh: 6.83, currentMode: 'fdsGen' })
    })
    await page.waitForFunction(() => {
        const canvases = Array.from(document.querySelectorAll('canvas')) as HTMLCanvasElement[]
        const gc = canvases.find((c) => c.className.includes('z-[5]'))
        return Boolean(gc && gc.width > 0 && gc.height > 0)
    }, null, { timeout: 10000 })
    await page.waitForTimeout(200)

    // Sample the Gridlines canvas (z-[5]) along a horizontal scanline between two rows (y = 2)
    const stats = await page.evaluate(() => {
        const canvases = Array.from(document.querySelectorAll('canvas')) as HTMLCanvasElement[]
        const gridCanvas = canvases.find((c) => c.className.includes('z-[5]')) || null
        if (!gridCanvas || gridCanvas.width === 0 || gridCanvas.height === 0) return null
        const ctx = gridCanvas.getContext('2d')!
        // Scan y=2 (between horizontal gridlines at y=0 and y~7) across first 350px
        const data = ctx.getImageData(0, 2, Math.min(350, gridCanvas.width), 1).data
        const lines: Array<{ widthPx: number; peakAlpha: number }> = []
        let inLine = false
        let widthPx = 0
        let peakAlpha = 0
        for (let x = 0; x < data.length / 4; x++) {
            const a = data[x * 4 + 3]
            if (a > 0) {
                inLine = true
                widthPx++
                if (a > peakAlpha) peakAlpha = a
            } else if (inLine) {
                lines.push({ widthPx, peakAlpha })
                inLine = false
                widthPx = 0
                peakAlpha = 0
            }
        }
        return {
            count: lines.length,
            widths: lines.map((l) => l.widthPx),
            alphas: lines.map((l) => l.peakAlpha),
            minAlpha: Math.min(...lines.map((l) => l.peakAlpha)),
            maxAlpha: Math.max(...lines.map((l) => l.peakAlpha)),
        }
    })

    expect(stats).not.toBeNull()
    expect(stats!.count).toBeGreaterThanOrEqual(20)
    // Every vertical gridline should be exactly 1px wide (no 2px smeared Moiré bands)
    expect(Math.max(...stats!.widths)).toBe(1)
    // Peak alpha across lines should be uniform (no dark/light periodic banding)
    expect(stats!.maxAlpha - stats!.minAlpha).toBeLessThanOrEqual(3)
})
