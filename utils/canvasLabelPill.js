/**
 * Draw a high-contrast dark pill badge on the 2D canvas so labels remain
 * legible over dense CAD text and gridlines.
 */
export function drawCanvasLabelPill(
    context,
    text,
    x,
    y,
    { borderColor = '#94a3b8', textColor = '#f8fafc', isHighlighted = false } = {}
) {
    if (!context || !text) return
    context.save()
    context.font = '600 11px sans-serif'
    const textWidth = context.measureText(text).width
    const padX = 6
    const boxW = textWidth + padX * 2
    const boxH = 18
    const boxX = x - padX
    const boxY = y - 13

    context.fillStyle = 'rgba(15, 23, 42, 0.90)'
    context.strokeStyle = isHighlighted ? '#facc15' : borderColor
    context.lineWidth = 1.5
    context.beginPath()
    if (typeof context.roundRect === 'function') {
        context.roundRect(boxX, boxY, boxW, boxH, 4)
    } else {
        context.rect(boxX, boxY, boxW, boxH)
    }
    context.fill()
    context.stroke()

    context.fillStyle = isHighlighted ? '#fef08a' : textColor
    context.textAlign = 'left'
    context.textBaseline = 'middle'
    context.fillText(text, x, boxY + boxH / 2)
    context.restore()
}

export function getDoorLabelColors(role) {
    if (role === 'always_open') return { borderColor: '#22c55e', textColor: '#86efac' }
    if (role === 'leakage') return { borderColor: '#f97316', textColor: '#fdba74' }
    return { borderColor: '#94a3b8', textColor: '#f8fafc' }
}

export function getDoorRoleLabel(role, leakCfg = {}) {
    if (role === 'leakage') {
        return leakCfg?.doorType === 'lift' ? 'Lift' : 'Leakage'
    }
    if (role === 'always_open') return 'Always Open'
    return role ? role.charAt(0).toUpperCase() + role.slice(1) : ''
}
