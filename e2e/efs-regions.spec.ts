import { test, expect } from '@playwright/test'
import fs from 'fs'
import path from 'path'

test.use({ channel: process.env.EFS_TEST_BROWSER })

const FIXTURE = path.join(
    __dirname,
    'fixtures/24369-UMC-01SI-ZZ-DR-A-0611-C01-Site_Plan.pdf',
)
const MEDIA = '/cursor/stores/self/media/efs-regions'
const ARTIFACTS = '/opt/cursor/artifacts'

// Page is rotated 90°. These are the scale-bar ends in the displayed page
// (points): 0 at the left of the bar, 50 m at the right. Measured from the
// PDF strokes, not from an assumed ratio.
const PAGE_WIDTH = 3370
const BAR_0 = { x: 3370 - 311.68, y: (251.76 + 260.28) / 2 }
const BAR_50 = { x: 3370 - 28.12, y: (251.76 + 260.28) / 2 }

function blankPlanPdf() {
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Contents 4 0 R >>',
        '<< /Length 0 >>\nstream\nendstream',
    ]
    let pdf = '%PDF-1.4\n'
    const offsets = [0]
    objects.forEach((object, i) => {
        offsets.push(Buffer.byteLength(pdf))
        pdf += `${i + 1} 0 obj\n${object}\nendobj\n`
    })
    const xref = Buffer.byteLength(pdf)
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
    pdf += offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
    return Buffer.from(pdf)
}

async function scrollPdfPoint(page: import('@playwright/test').Page, overlay: import('@playwright/test').Locator, x: number, y: number) {
    const box = (await overlay.boundingBox())!
    const dx = box.x + x - 780
    const dy = box.y + y - 360
    await page.evaluate(([sx, sy]) => window.scrollBy(sx, sy), [dx, dy])
}

async function pdfPoint(page: import('@playwright/test').Page, overlay: import('@playwright/test').Locator, x: number, y: number) {
    await scrollPdfPoint(page, overlay, x, y)
    const box = (await overlay.boundingBox())!
    return { x: box.x + x, y: box.y + y }
}

async function pdfDrag(
    page: import('@playwright/test').Page,
    overlay: import('@playwright/test').Locator,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
) {
    const start = await pdfPoint(page, overlay, x1, y1)
    const box = (await overlay.boundingBox())!
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(box.x + x2, box.y + y2, { steps: 12 })
    await page.mouse.up()
}

test('elevation PDF regions: calibrate the printed 50 m bar and post one BRE elevation', async ({ page }) => {
    test.setTimeout(240000)
    fs.mkdirSync(MEDIA, { recursive: true })
    fs.mkdirSync(ARTIFACTS, { recursive: true })
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.addInitScript(() => localStorage.setItem('upload-canvas-username', 'Canvas test'))
    await page.route('**/projects**', (route) => route.fulfill({ json: [] }))

    const calculateBodies: unknown[] = []
    page.on('request', (request) => {
        if (request.url().includes('/efs/calculate') && request.method() === 'POST') {
            calculateBodies.push(request.postDataJSON())
        }
    })

    await page.goto('/')
    await page.getByRole('button', { name: 'Radiation', exact: true }).click()
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'blank.pdf',
        mimeType: 'application/pdf',
        buffer: blankPlanPdf(),
    })
    await expect(page.locator('canvas.z-10')).toBeVisible()
    await page.evaluate(() => {
        const store = (window as any).__useStore
        store.getState().setCurrentMode('efs')
        store.setState({ tool: 'selection', efsColumnSpacing: 8, efsFireTempC: 1040 })
    })

    const tools = page.getByRole('complementary', { name: 'Drawing tools' })
    await tools.getByLabel('Elevation PDF file').setInputFiles(FIXTURE)
    const overlay = page.getByTestId('elevation-overlay')
    await expect(overlay).toBeVisible({ timeout: 90000 })

    const size = await page.evaluate(() => {
        const store = (window as any).__useStore.getState()
        const pdf = store.efsElevationPdfById[store.efsActiveElevationSheetId]
        return { width: pdf.width, height: pdf.height }
    })
    const render = size.width / PAGE_WIDTH
    const bar0 = { x: BAR_0.x * render, y: BAR_0.y * render }
    const bar50 = { x: BAR_50.x * render, y: BAR_50.y * render }

    // A placeholder facade so the scale can be stored on an elevation. The
    // 0–50 m clicks are the printed scale bar. The real facade is drawn after
    // that measured px/m is known, so the metre spans are the bar's scale.
    await tools.getByRole('button', { name: 'Draw facade' }).click()
    await pdfDrag(page, overlay, bar0.x, bar0.y + 40, bar0.x + 80, bar0.y + 80)
    await tools.getByRole('button', { name: 'Calibrate Elevation 1' }).click()
    const a = await pdfPoint(page, overlay, bar0.x, bar0.y)
    await page.mouse.click(a.x, a.y)
    const b = await pdfPoint(page, overlay, bar50.x, bar50.y)
    await page.mouse.click(b.x, b.y)
    await page.getByPlaceholder('Enter scale line length (m)').fill('50')
    await page.getByRole('button', { name: 'Enter', exact: true }).click()
    await expect(tools.getByText(/px\/m/)).toBeVisible()
    const ppm = await page.evaluate(() => {
        const elevation = (window as any).__useStore.getState().efsElevations[0]
        return elevation.scale.pxPerMetre as number
    })

    // Facade sits just under the printed scale bar: 30 m wide, 20 m high,
    // using the px/m just measured on that bar. Calibrate this facade on the
    // same 0 and 50 m ticks, then drop the placeholder.
    const facade = { x: bar0.x, y: bar0.y + 30, w: 30 * ppm, h: 20 * ppm }
    const m = (metres: number) => metres * ppm
    await tools.getByRole('button', { name: 'Draw facade' }).click()
    await pdfDrag(page, overlay, facade.x, facade.y, facade.x + facade.w, facade.y + facade.h)
    await tools.getByRole('button', { name: 'Calibrate Elevation 2' }).click()
    const c = await pdfPoint(page, overlay, bar0.x, bar0.y)
    await page.mouse.click(c.x, c.y)
    const d = await pdfPoint(page, overlay, bar50.x, bar50.y)
    await page.mouse.click(d.x, d.y)
    await page.getByPlaceholder('Enter scale line length (m)').fill('50')
    await page.getByRole('button', { name: 'Enter', exact: true }).click()
    await tools.getByRole('button', { name: 'Remove Elevation 1' }).click()

    // Protected: the right 10 m, everything above 9 m on the left 20 m, and the
    // 1 m band between 6 m and 7 m. Unprotected remainders are 20×6 and 20×2.
    const bottom = facade.y + facade.h
    const protectedRects = [
        { x: facade.x + m(20), y: facade.y, w: m(10), h: facade.h },
        { x: facade.x, y: facade.y, w: m(20), h: m(11) },
        { x: facade.x, y: bottom - m(7), w: m(20), h: m(1) },
    ]
    await tools.getByRole('button', { name: 'Protected area', exact: true }).click()
    for (const rect of protectedRects) {
        await pdfDrag(page, overlay, rect.x, rect.y, rect.x + rect.w, rect.y + rect.h)
    }
    await expect(tools.getByText(/3 areas/)).toBeVisible()

    const shot = async (name: string) => {
        const mediaPath = path.join(MEDIA, name)
        const artifactPath = path.join(ARTIFACTS, name)
        await page.screenshot({ path: mediaPath })
        fs.copyFileSync(mediaPath, artifactPath)
    }
    await scrollPdfPoint(page, overlay, facade.x + facade.w / 2, facade.y + facade.h / 2)
    await shot('regions-facade.png')

    const panel = page.getByRole('complementary', { name: 'Calculation parameters and results' })
    await panel.getByRole('button', { name: 'Enclosing rectangle (BRE 135)' }).click()
    await expect(panel.getByText(/ignores where on the facade/)).toHaveCount(0)
    await expect(panel.getByText(/sent as regions/)).toBeVisible()
    await panel.getByPlaceholder('enter').fill('5')
    await panel.getByRole('button', { name: 'Calc', exact: true }).click()

    await expect(panel.getByRole('heading', { name: 'Results per elevation' })).toBeVisible({ timeout: 20000 })
    const table = panel.locator('table').last()
    await expect(table.getByRole('row')).toHaveCount(2)
    await expect(table.getByText('160.0')).toBeVisible()
    await expect(table.getByText('20.0')).toBeVisible()
    await expect(table.getByText('9.0')).toBeVisible()
    await expect(table.getByText('22.5%')).toBeVisible()
    await expect(table.getByText('73.0%')).toBeVisible()
    await page.setViewportSize({ width: 2800, height: 1200 })
    await panel.getByRole('button', { name: 'Expand', exact: true }).click()
    await page.evaluate(() => {
        const panelEl = document.querySelector('.efs-calculation-panel') as HTMLElement | null
        if (panelEl) panelEl.style.width = '1500px'
        document.querySelectorAll('.overflow-x-auto').forEach((el) => {
            const node = el as HTMLElement
            node.style.overflow = 'visible'
        })
    })
    await shot('regions-result-after.png')
    const tableMedia = path.join(MEDIA, 'regions-result-table.png')
    const tableArtifact = path.join(ARTIFACTS, 'regions-result-table.png')
    await table.screenshot({ path: tableMedia })
    fs.copyFileSync(tableMedia, tableArtifact)

    expect(calculateBodies).toHaveLength(1)
    const body = calculateBodies[0] as {
        is_commercial: boolean
        elevations: Array<{
            width: number
            height: number
            boundary_distance: number
            has_suppression: boolean
            regions?: Array<{ start: number, end: number, base: number, top: number }>
        }>
    }
    expect(body.is_commercial).toBe(true)
    expect(body.elevations).toHaveLength(1)
    const elevation = body.elevations[0]
    expect(elevation.boundary_distance).toBeCloseTo(5, 1)
    expect(elevation.has_suppression).toBe(false)
    expect(elevation.width).toBeCloseTo(30, 1)
    expect(elevation.height).toBeCloseTo(20, 1)
    expect(elevation.regions).toHaveLength(2)
    const piece = (top: number) => elevation.regions!.find((region) => Math.abs(region.top - top) < 0.05)
    expect(piece(6)).toMatchObject({ start: expect.closeTo(0, 1), end: expect.closeTo(20, 1), base: expect.closeTo(0, 1) })
    expect(piece(9)).toMatchObject({ start: expect.closeTo(0, 1), end: expect.closeTo(20, 1), base: expect.closeTo(7, 1) })
})
