// Dark theme. Up and Down differ in hue AND carry arrows and labels, so they never rely on red/green alone.
export const theme = {
  bg: '#0d0f14',
  card: '#161a22',
  cardBorder: '#252b36',
  text: '#f2f4f8',
  muted: '#8a93a6',
  up: '#36c2f2', // sky blue
  down: '#ff9f43', // amber
  accent: '#c3f53c',
  danger: '#ff6b6b',
  hot: '#ff3d7f', // opponent / degen pink
  gold: '#ffd23f', // fight HUD trim and hit words
  radius: 18,
  comic: 'Bangers_400Regular', // Bangers by Vernon Adams, SIL OFL
}
export const sideColor = (side: 'UP' | 'DOWN') => (side === 'UP' ? theme.up : theme.down)
export const sideLabel = (side: 'UP' | 'DOWN') => (side === 'UP' ? '▲ Up' : '▼ Down')
