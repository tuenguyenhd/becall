import Svg, { Circle, Ellipse, G, Path } from 'react-native-svg'
import { theme } from '@/constants/theme'

/** BeCall's own gecko (Gecko Bot, Ask Gecko). Original drawing, not Coingecko's logo. */
export function GeckoIcon({ size = 24, color = theme.accent }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 128 128">
      <G fill="none" stroke={color} strokeLinecap="round" strokeLinejoin="round">
        <Path d="M64 84 C64 100 60 110 70 116 C80 121 90 114 86 106 C83 100 76 103 78 108" strokeWidth={9} />
        <Path d="M57 50 L40 40 L34 30" strokeWidth={7} />
        <Path d="M71 50 L88 40 L94 30" strokeWidth={7} />
        <Path d="M57 76 L40 86 L34 96" strokeWidth={7} />
        <Path d="M71 76 L88 86 L94 96" strokeWidth={7} />
      </G>
      <G fill={color}>
        <Circle cx={34} cy={29} r={5.5} />
        <Circle cx={94} cy={29} r={5.5} />
        <Circle cx={34} cy={97} r={5.5} />
        <Circle cx={94} cy={97} r={5.5} />
        <Ellipse cx={64} cy={63} rx={12} ry={24} />
        <Ellipse cx={64} cy={30} rx={14} ry={15} />
      </G>
      <Circle cx={56.5} cy={24} r={5} fill={theme.bg} />
      <Circle cx={71.5} cy={24} r={5} fill={theme.bg} />
      <Circle cx={57.8} cy={22.6} r={1.7} fill={theme.text} />
      <Circle cx={72.8} cy={22.6} r={1.7} fill={theme.text} />
    </Svg>
  )
}
