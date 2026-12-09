import { test, expect } from '@playwright/test'
test.use({ channel: process.env.EFS_TEST_BROWSER })

function buildPdf(objects: string[]) {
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

function blankPlanPdf() {
    return buildPdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 1000] /Resources << >> /Contents 4 0 R >>',
        '<< /Length 0 >>\nstream\nendstream',
    ])
}

// One sheet, two labelled elevations side by side.
function twoElevationPdf() {
    const stream = [
        '0.12 0.35 0.55 RG',
        '1.5 w',
        '24 40 250 280 re S',
        '320 40 250 280 re S',
        '0 0 0 rg',
        'BT /F1 16 Tf 48 340 Td (NORTH ELEVATION) Tj ET',
        'BT /F1 16 Tf 344 340 Td (EAST ELEVATION) Tj ET',
    ].join('\n')
    return buildPdf([
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 620 400] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
        `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ])
}

async function drag(page: import('@playwright/test').Page, x1: number, y1: number, x2: number, y2: number) {
    await page.mouse.move(x1, y1)
    await page.mouse.down()
    await page.mouse.move(x2, y2, { steps: 10 })
    await page.mouse.up()
}

test('elevation PDF: two facades on one sheet, per-elevation scale, areas, and calc', async ({ page }) => {
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.addInitScript(() => localStorage.setItem('upload-canvas-username', 'Canvas test'))
    await page.route('**/projects**', (route) => route.fulfill({ json: [] }))
    await page.goto('/')
    await page.getByRole('button', { name: 'Radiation', exact: true }).click()
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'site.pdf',
        mimeType: 'application/pdf',
        buffer: blankPlanPdf(),
    })
    await expect(page.locator('canvas.z-10')).toBeVisible()
    await page.evaluate(() => {
        const store = (window as any).__useStore
        // Switching into EFS clears canvas dimensions. Put them back from the
        // rendered site-plan bitmap so the wall/boundary convert to metres.
        store.getState().setCurrentMode('efs')
        const pdfCanvas = [...document.querySelectorAll('canvas')].find((c) => !c.className.includes('z-10')) as HTMLCanvasElement
        store.setState({
            tool: 'selection',
            pixelsPerMesh: 1,
            canvasDimensions: { width: pdfCanvas.width, height: pdfCanvas.height },
            efsColumnSpacing: 8,
            efsFireTempC: 1040,
            efsCalcDone: false,
            elements: [
                { id: 1, type: 'polyline', comments: 'efsWall', points: [{ x: 0, y: 200 }, { x: 300, y: 200 }] },
                { id: 2, type: 'polyline', comments: 'efsBoundary', points: [{ x: 0, y: 150 }, { x: 300, y: 150 }] },
            ],
        })
        store.getState().setConvertedPoints()
    })

    const tools = page.getByRole('complementary', { name: 'Drawing tools' })
    await tools.getByLabel('Elevation PDF file').setInputFiles({
        name: 'two-elevations.pdf',
        mimeType: 'application/pdf',
        buffer: twoElevationPdf(),
    })
    await expect(page.getByTestId('elevation-overlay')).toBeVisible({ timeout: 20000 })
    await expect(tools.getByRole('button', { name: 'two-elevations.pdf' })).toBeVisible()

    const overlay = page.getByTestId('elevation-overlay')
    const boxOf = async () => (await overlay.boundingBox())!
    await tools.getByRole('button', { name: 'Draw facade' }).click()
    let box = await boxOf()
    // Rendered page is 620×400 pt at 1.5×. North is the left drawing, East the right.
    await drag(page, box.x + 40, box.y + 50, box.x + 400, box.y + 520)
    await tools.getByRole('button', { name: 'Draw facade' }).click()
    box = await boxOf()
    await drag(page, box.x + 470, box.y + 50, box.x + 860, box.y + 520)

    await page.getByRole('textbox', { name: 'Elevation name Elevation 1' }).fill('North')
    await page.getByRole('textbox', { name: 'Elevation name Elevation 2' }).fill('East')
    await page.screenshot({ path: 'e2e/efs-elevation-before.png' })

    await tools.getByLabel('Link North to plan elevation').selectOption('1')

    async function calibrate(name: string, metres: string, xOffset: number) {
        await tools.getByRole('button', { name: `Calibrate ${name}` }).scrollIntoViewIfNeeded()
        await tools.getByRole('button', { name: `Calibrate ${name}` }).click()
        const live = await boxOf()
        await page.mouse.click(live.x + xOffset, live.y + 200)
        await page.mouse.click(live.x + xOffset + 200, live.y + 200)
        await page.getByPlaceholder('Enter scale line length (m)').fill(metres)
        await page.getByRole('button', { name: 'Enter', exact: true }).click()
    }
    await calibrate('North', '20', 80)
    await calibrate('East', '16', 520)
    await expect(tools.getByText(/px\/m/)).toHaveCount(2)

    await tools.getByRole('button', { name: 'Protected area' }).first().click()
    box = await boxOf()
    await drag(page, box.x + 70, box.y + 90, box.x + 200, box.y + 420)
    await tools.getByRole('button', { name: 'Unprotected area' }).last().click()
    box = await boxOf()
    await drag(page, box.x + 530, box.y + 140, box.x + 700, box.y + 320)

    const north = tools.getByTestId('elevation-calc-North')
    const east = tools.getByTestId('elevation-calc-East')
    await expect(north).toContainText(/Unprotected \d+\.\d m²/)
    await expect(north).toContainText(/Protected (?!0\.0)\d+\.\d m²/)
    await expect(north).toContainText(/boundary 5\.0 m/)
    await expect(north).toContainText(/required boundary/)
    await expect(east).toContainText(/Protected 0\.0 m²/)
    await expect(east).toContainText(/required boundary/)
    await page.screenshot({ path: 'e2e/efs-elevation-after.png', fullPage: true })
})
