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

test('FDS Inputs panel preserves focus and allows multi-character numeric typing across tabs', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('upload-canvas-username', 'Canvas test'))
    await page.route('**/projects**', async (route) => {
        const method = route.request().method()
        if (method === 'GET') {
            await route.fulfill({ json: [] })
            return
        }
        if (method === 'POST') {
            await route.fulfill({
                json: {
                    id: 'proj-fds-inputs-focus',
                    name: 'FDS Inputs Focus',
                    floors: [{ id: 'floor-0', floor_number: 0, name: 'Fire Floor' }],
                },
            })
            return
        }
        await route.fulfill({ json: {} })
    })

    await page.goto('/')
    await expect(page.getByText('Signing in with Microsoft')).toHaveCount(0)

    const newProject = page.getByRole('button', { name: '+ New Project' })
    await expect(newProject).toBeVisible({ timeout: 30000 })
    await newProject.click()
    await page.getByPlaceholder('Project name').fill('FDS Inputs Focus')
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

    // Switch to FDS mode with an extract element so all tabs have inputs
    await page.evaluate(() => {
        const s = (window as any).__useStore || (window as any).__store
        s.setState({
            currentMode: 'fdsGen',
            wallHeight: '2.7',
            fireDimension: 1.5,
            simEndTime: 1200,
            commonCorridorMode: true,
            scenarioType: 'FSA',
            extractConfig: {
                'extract-e2e-1': {
                    type: 'mechanical',
                    flowRate: 3.0,
                    tauV: -10,
                    shaftWidth: 0.9,
                    shaftDepth: 0.9,
                    openingHeight: 1.3,
                    openingBase: 0.9,
                    activation: 'always_open',
                    activationTime: null,
                },
            },
            elements: [
                { id: 'extract-e2e-1', type: 'line', points: [{ x: 100, y: 100 }, { x: 200, y: 100 }], comments: 'extract' },
            ],
        })
    })

    // Open FDS Inputs panel
    const inputsBtn = page.locator('button:has-text("Inputs")').last()
    await inputsBtn.waitFor({ state: 'visible', timeout: 15000 })
    await inputsBtn.click()

    const panel = page.getByRole('complementary', { name: 'FDS Inputs' })
    await expect(panel).toBeVisible()

    // 1. General tab: Wall Height (m)
    const wallInput = panel.locator('h2:has-text("Wall Height (m):") + input')
    await wallInput.click()
    await wallInput.press('Control+A')
    await wallInput.pressSequentially('3.25', { delay: 30 })
    await expect(wallInput).toBeFocused()
    await expect(wallInput).toHaveValue('3.25')

    // 2. Fire tab: Fire Dimension (m)
    await panel.getByRole('button', { name: 'Fire' }).click()
    const dimInput = panel.locator('h2:has-text("Fire Dimension (m)") + p + input')
    await dimInput.click()
    await dimInput.press('Control+A')
    await dimInput.press('Backspace')
    await expect(dimInput).toHaveValue('')
    await dimInput.pressSequentially('2.45', { delay: 30 })
    await expect(dimInput).toBeFocused()
    await expect(dimInput).toHaveValue('2.45')
    await dimInput.press('Enter')

    // 3. Extracts tab: TAU_V (s) negative number typing
    await panel.getByRole('button', { name: 'Extracts' }).click()
    const tauInput = panel.locator('label:has-text("TAU_V (s):") input')
    await tauInput.click()
    await tauInput.press('Control+A')
    await tauInput.press('Backspace')
    await tauInput.pressSequentially('-15', { delay: 30 })
    await expect(tauInput).toBeFocused()
    await expect(tauInput).toHaveValue('-15')
    await tauInput.press('Enter')

    const screenshotDir = process.env.E2E_SCREENSHOT_DIR
    if (screenshotDir) {
        await page.screenshot({ path: path.join(screenshotDir, 'fds-inputs-extracts-tauv.png') })
    }

    // Verify committed store values
    const finalState = await page.evaluate(() => {
        const s = (window as any).__useStore || (window as any).__store
        const st = s.getState()
        return {
            wallHeight: st.wallHeight,
            fireDimension: st.fireDimension,
            tauV: st.extractConfig?.['extract-e2e-1']?.tauV,
        }
    })
    expect(finalState).toEqual({
        wallHeight: '3.25',
        fireDimension: 2.45,
        tauV: -15,
    })
})
