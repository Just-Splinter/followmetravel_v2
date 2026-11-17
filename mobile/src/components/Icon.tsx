import { memo } from 'react';
import { I18nManager } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

/**
 * Line icons of the mockups: 24-unit grid, 1.8 stroke, round caps. Directional glyphs mirror in
 * Arabic (spec §6). Icons are decorative: the button around them carries the label.
 */
const GLYPHS = {
  today: <><Circle cx={12} cy={12} r={4} /><Path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4" /></>,
  dossiers: <><Path d="M4 7h16v12H4z" /><Path d="M8 7V5h8v2" /></>,
  messages: <Path d="M5 18l-1 3 3-1a9 9 0 1 0-2-2z" />,
  pilotage: <Path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />,
  figures: <><Circle cx={12} cy={12} r={8.5} /><Path d="M12 3.5V12l6 4" /></>,
  departures: <><Path d="M3 17h18" /><Path d="M5.5 14.5L4 9l2-.5 2.5 3 4-1-2.5-6 2.2-.6 5 5.6 3.3-.9a1.6 1.6 0 0 1 .8 3.1L7 14.8a1.5 1.5 0 0 1-1.5-.3z" /></>,
  cash: <><Rect x={3} y={6} width={18} height={12} rx={2} /><Circle cx={12} cy={12} r={2.5} /><Path d="M6.5 9.5v5M17.5 9.5v5" /></>,
  plus: <Path d="M12 5v14M5 12h14" />,
  search: <><Circle cx={11} cy={11} r={6.5} /><Path d="M16 16l4 4" /></>,
  back: <Path d="M15 6l-6 6 6 6" />,
  chevron: <Path d="M9 6l6 6-6 6" />,
  close: <Path d="M6.5 6.5l11 11M17.5 6.5l-11 11" />,
  phone: <Path d="M5 4h3.5l1.7 4.3-2.2 1.4a11 11 0 0 0 6.3 6.3l1.4-2.2 4.3 1.7V19a1.5 1.5 0 0 1-1.6 1.5A16.5 16.5 0 0 1 3.5 5.6 1.5 1.5 0 0 1 5 4z" />,
  whatsapp: <><Path d="M4.5 19.5l1.2-3.6A8 8 0 1 1 8.6 18.6z" /><Path d="M9.3 9.3c.4 2.3 2.4 4.4 5.2 5.2" /></>,
  clock: <><Circle cx={12} cy={12} r={8} /><Path d="M12 8v4l3 2" /></>,
  doc: <><Path d="M7 3h7l5 5v13H7z" /><Path d="M14 3v5h5" /></>,
  bell: <><Path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z" /><Path d="M10 21a2 2 0 0 0 4 0" /></>,
  camera: <><Path d="M4 8h3l1.5-2.5h7L17 8h3v11H4z" /><Circle cx={12} cy={13} r={3.5} /></>,
  receipt: <><Path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" /><Path d="M9 8h6M9 12h6M9 16h3" /></>,
  check: <Path d="M5 12.5l4.5 4.5L19 7.5" />,
  alert: <><Circle cx={12} cy={12} r={8.5} /><Path d="M12 7.5v5.5M12 16.2v.3" /></>,
  offline: <><Path d="M7 18h10.5a3.5 3.5 0 0 0 .6-6.95A6 6 0 0 0 7.2 9.1 4.5 4.5 0 0 0 7 18z" /><Path d="M4 4l16 16" /></>,
  sync: <><Path d="M19.5 8.5A8 8 0 0 0 5 7.5M4.5 15.5A8 8 0 0 0 19 16.5" /><Path d="M19.5 4v4.5H15M4.5 20v-4.5H9" /></>,
  eye: <><Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><Circle cx={12} cy={12} r={3} /></>,
  eyeOff: <><Path d="M4 4l16 16M9.9 6A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a16 16 0 0 1-2.6 3.4M6.6 7.7C4 9.5 2.5 12 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.3-1.1" /><Path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /></>,
  user: <><Circle cx={12} cy={8.5} r={3.5} /><Path d="M5 20a7 7 0 0 1 14 0" /></>,
  userPlus: <><Circle cx={10} cy={8.5} r={3.5} /><Path d="M3.5 20a6.5 6.5 0 0 1 13 0M18 8v6M15 11h6" /></>,
  quote: <><Path d="M7 3h7l5 5v13H7z" /><Path d="M10 12h6M10 15.5h6M10 8.5h2" /></>,
  passport: <><Rect x={5} y={3} width={14} height={18} rx={2} /><Circle cx={12} cy={10} r={3} /><Path d="M9 16.5h6" /></>,
  faceid: <><Path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" /><Path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 16a3.5 3.5 0 0 0 5 0" /></>,
  shield: <><Path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z" /><Path d="M9 12l2 2 4-4" /></>,
  device: <><Rect x={7} y={3} width={10} height={18} rx={2} /><Path d="M11 18h2" /></>,
  calendar: <><Rect x={4} y={5.5} width={16} height={14.5} rx={2.5} /><Path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></>,
  more: <Path d="M5.5 12h.01M12 12h.01M18.5 12h.01" strokeWidth={3} />,
  users: <><Circle cx={9} cy={8.5} r={3} /><Path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><Circle cx={17} cy={9.5} r={2.5} /><Path d="M16 14.2a4.5 4.5 0 0 1 5 4.8" /></>,
  inbox: <><Path d="M4 13l2.5-7h11L20 13v6H4z" /><Path d="M4 13h4.5l1 2h5l1-2H20" /></>,
} as const;

export type IconName = keyof typeof GLYPHS;
const MIRRORED = new Set<IconName>(['back', 'chevron']);

export const Icon = memo(function Icon({ name, size = 20, color, strokeWidth = 1.8 }: { name: IconName; size?: number; color: string; strokeWidth?: number }) {
  const flip = I18nManager.isRTL && MIRRORED.has(name);
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: [{ scaleX: -1 }] } : undefined} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {GLYPHS[name]}
    </Svg>
  );
});
