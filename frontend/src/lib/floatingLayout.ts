export function centeredFloatingLeft(anchorX: number, panelWidth: number, containerWidth: number, margin = 8): number {
  const centered = anchorX - panelWidth / 2
  const maxLeft = Math.max(margin, containerWidth - panelWidth - margin)
  return Math.min(Math.max(margin, centered), maxLeft)
}
