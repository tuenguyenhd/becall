export function formatPrice(p: number) {
  if (p >= 1) return `$${p.toLocaleString('en-US', { maximumFractionDigits: 4 })}`
  // Keep 4 significant digits including trailing zeros ($0.01200, not $0.012).
  return p >= 1e-6 ? `$${p.toPrecision(4)}` : `$${p.toExponential(3)}`
}

export function formatUsdCompact(v: number | null | undefined) {
  if (v === null || v === undefined) return '–'
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`
  return `$${v.toFixed(0)}`
}

export function formatPct(v: number | null | undefined, digits = 1) {
  if (v === null || v === undefined) return '–'
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`
}

export function formatCountdown(seconds: number) {
  if (seconds <= 0) return 'settling…'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s).padStart(2, '0')}`
}
