/**
 * Render page 1 of a PDF (ArrayBuffer or URL) to { coloured, greyscaled, width, height }
 * ImageData objects on an offscreen canvas without mutating the main PDF canvas.
 */
export async function renderPdfToImageData(pdfSource, scale = 1.5) {
    const pdfjs = await import('pdfjs-dist/build/pdf')
    if (pdfjs.GlobalWorkerOptions && !pdfjs.GlobalWorkerOptions.workerSrc) {
        pdfjs.GlobalWorkerOptions.workerSrc = `//cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjs.version}/pdf.worker.min.js`
    }
    const source = typeof pdfSource === 'string' ? pdfSource : { data: pdfSource }
    const pdf = await pdfjs.getDocument(source).promise
    const page = await pdf.getPage(1)
    const viewport = page.getViewport({ scale })

    const canvas = document.createElement('canvas')
    canvas.width = viewport.width
    canvas.height = viewport.height
    const context = canvas.getContext('2d')

    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: context, viewport }).promise

    const coloured = context.getImageData(0, 0, canvas.width, canvas.height)
    const cdata = coloured.data
    for (let i = 0; i < cdata.length; i += 4) {
        const a = cdata[i + 3]
        if (a < 255) {
            const alpha = a / 255
            cdata[i] = Math.round(cdata[i] * alpha + 255 * (1 - alpha))
            cdata[i + 1] = Math.round(cdata[i + 1] * alpha + 255 * (1 - alpha))
            cdata[i + 2] = Math.round(cdata[i + 2] * alpha + 255 * (1 - alpha))
            cdata[i + 3] = 255
        }
    }

    const greyscaled = context.getImageData(0, 0, canvas.width, canvas.height)
    const gdata = greyscaled.data
    for (let i = 0; i < gdata.length; i += 4) {
        const a = gdata[i + 3]
        let r = gdata[i]
        let g = gdata[i + 1]
        let b = gdata[i + 2]
        if (a < 255) {
            const alpha = a / 255
            r = Math.round(r * alpha + 255 * (1 - alpha))
            g = Math.round(g * alpha + 255 * (1 - alpha))
            b = Math.round(b * alpha + 255 * (1 - alpha))
        }
        const avg = (r + g + b) / 3
        gdata[i] = avg
        gdata[i + 1] = avg
        gdata[i + 2] = avg
        gdata[i + 3] = 255
    }

    return {
        pdfData: { coloured, greyscaled },
        width: canvas.width,
        height: canvas.height,
    }
}
