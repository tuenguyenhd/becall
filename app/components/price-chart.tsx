import { useState } from 'react'
import { View } from 'react-native'
import Svg, { Line, Polyline } from 'react-native-svg'
import { theme } from '@/constants/theme'

/** Line chart of [t, price] points. Optional horizontal marker (e.g. the call's opening price). */
export function PriceChart({
  points,
  height = 120,
  marker,
  splitIndex,
}: {
  points: [number, number][]
  height?: number
  marker?: number
  /** Draws a vertical divider at this point (e.g. "then" vs "what happened next"). */
  splitIndex?: number
}) {
  const [width, setWidth] = useState(0)
  const prices = points.map((p) => p[1]).concat(marker === undefined ? [] : [marker])
  const min = Math.min(...prices)
  const max = Math.max(...prices)
  const span = max - min || 1
  const y = (v: number) => height - 4 - ((v - min) / span) * (height - 8)
  const x = (i: number) => (points.length > 1 ? (i / (points.length - 1)) * width : 0)
  const up = points.length > 1 && points[points.length - 1][1] >= points[0][1]

  return (
    <View style={{ height }} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {width > 0 && points.length > 1 ? (
        <Svg width={width} height={height}>
          {splitIndex !== undefined && splitIndex > 0 && splitIndex < points.length ? (
            <Line
              x1={x(splitIndex)}
              x2={x(splitIndex)}
              y1={0}
              y2={height}
              stroke={theme.text}
              strokeOpacity={0.35}
              strokeDasharray="3 5"
            />
          ) : null}
          {marker !== undefined ? (
            <Line x1={0} x2={width} y1={y(marker)} y2={y(marker)} stroke={theme.muted} strokeDasharray="4 4" />
          ) : null}
          <Polyline
            points={points.map((p, i) => `${x(i)},${y(p[1])}`).join(' ')}
            fill="none"
            stroke={up ? theme.up : theme.down}
            strokeWidth={2.5}
          />
        </Svg>
      ) : null}
    </View>
  )
}
