import path from 'path'
import { test, expect } from '@playwright/test'

test('EFS Export Report Images modal previews Site Plan Overview + elevations and downloads ZIP', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('upload-canvas-username', 'Canvas test'))
    await page.route('**/projects**', (route) => route.fulfill({ json: [] }))

    await page.goto('/')
    await page.getByRole('button', { name: 'Radiation', exact: true }).click()

    const pdfPath = path.resolve(process.cwd(), 'e2e/fixtures/24369-UMC-01SI-ZZ-DR-A-0611-C01-Site_Plan.pdf')
    await page.locator('input[type=file]').setInputFiles(pdfPath)

    // Wait for PDF canvas to render non-zero dimensions
    await page.waitForFunction(() => {
        const s = (window as any).__useStore?.getState()
        return s?.canvasDimensions?.width > 0 && s?.canvasDimensions?.height > 0
    })

    // Seed a 4-sided building + surrounding boundary in EFS mode with clean report display
    await page.evaluate(() => {
        const store = (window as any).__useStore
        const { width, height } = store.getState().canvasDimensions
        const cx = width / 2
        const cy = height / 2
        const bw = width * 0.25
        const bh = height * 0.16
        const bx = width * 0.34
        const by = height * 0.25

        store.getState().setCurrentMode('efs')
        store.setState({
            tool: 'selection',
            pixelsPerMesh: 0.5,
            efsColumnSpacing: 10,
            efsCalcDone: false,
            efsProtectedByElev: {},
            efsShowDistanceArrows: false,
            efsShowDistances: false,
            efsShowBayLabels: false,
            efsShowGridNumbers: false,
            elements: [
                {
                    id: 1,
                    type: 'polyline',
                    comments: 'efsWall',
                    points: [
                        { x: cx - bw, y: cy - bh },
                        { x: cx + bw, y: cy - bh },
                        { x: cx + bw, y: cy + bh },
                        { x: cx - bw, y: cy + bh },
                        { x: cx - bw, y: cy - bh },
                    ],
                },
                {
                    id: 2,
                    type: 'polyline',
                    comments: 'efsBoundary',
                    points: [
                        { x: cx - bx, y: cy - by },
                        { x: cx + bx, y: cy - by },
                        { x: cx + bx, y: cy + by },
                        { x: cx - bx, y: cy + by },
                        { x: cx - bx, y: cy - by },
                    ],
                },
            ],
        })
    })

    const right = page.getByRole('complementary', { name: 'Calculation parameters and results' })
    await expect(right).toBeVisible()
    await right.getByRole('button', { name: 'Report & Export', exact: true }).click()

    const dialog = page.getByRole('dialog', { name: 'Export EFS report images' })
    await expect(dialog).toBeVisible()

    // Wait for Site Plan Overview + 4 elevation thumbnails to render as PNG data URLs
    const overviewImg = dialog.getByAltText('Site Plan Overview preview')
    await expect(overviewImg).toBeVisible({ timeout: 15000 })
    await expect(overviewImg).toHaveAttribute('src', /^data:image\/png;base64,/)

    for (const label of ['North', 'East', 'South', 'West']) {
        const img = dialog.getByAltText(`${label} preview`)
        await expect(img).toBeVisible({ timeout: 15000 })
        await expect(img).toHaveAttribute('src', /^data:image\/png;base64,/)
    }

    await page.screenshot({ path: 'scratch/efs-export-modal-preview.png' })

    // Uncheck one elevation (e.g., East), rename Elev 1, close & reopen modal to verify persistence
    await dialog.getByLabel('Elev 2').uncheck()
    await dialog.getByLabel('Elevation 1 name').fill('North-East Warehouse')
    await dialog.getByRole('button', { name: 'Close', exact: true }).click()
    await expect(dialog).toBeHidden()

    await right.getByRole('button', { name: 'Report & Export', exact: true }).click()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByLabel('Elev 2')).not.toBeChecked()
    await expect(dialog.getByLabel('Elevation 1 name')).toHaveValue('North-East Warehouse')

    const downloadBtn = dialog.getByRole('button', { name: /Download ZIP \(4 PNGs\)/ })
    await expect(downloadBtn).toBeVisible()

    const [download] = await Promise.all([
        page.waitForEvent('download'),
        downloadBtn.click(),
    ])
    expect(download.suggestedFilename()).toBe('EFS_Report_Images.zip')

    // Switch to Report Section (.docx) tab and verify live .docx generation against :8001
    await dialog.getByRole('button', { name: 'Report Section (.docx)', exact: true }).click()
    await expect(dialog.getByText('Space Separation - Overview')).toBeVisible()
    await expect(dialog.getByText('North-East Warehouse', { exact: true })).toBeVisible()

    await page.screenshot({ path: 'scratch/efs-report-section-tab.png' })

    const docxBtn = dialog.getByRole('button', { name: 'Download EFS Section (.docx)', exact: true })
    const [docxDownload] = await Promise.all([
        page.waitForEvent('download'),
        docxBtn.click(),
    ])
    expect(docxDownload.suggestedFilename()).toBe('EFS_BR187_Report.docx')
})
