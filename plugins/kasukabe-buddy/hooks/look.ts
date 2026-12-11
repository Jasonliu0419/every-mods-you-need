import type { BoxProps, ThemeColors, ThemeSetArgs, ThemeSound, ThemeStyle } from 'claude-code';
import { makeColors } from './make-colors.js';

export const COLOR_DEFINITION = {
  label: '春日部・白天與傍晚', id: 'kasukabe-buddy',
  roles: { accent: '#6FB7E9', danger: '#D7332F', success: '#3F8A3A', warning: '#F2C230', pro: '#8C38B4' },
  light: { gray: { anchors: {
    'surface-0': '#FAF5EA', 'surface-1': '#FDF9F1', 'surface-2': '#FFFCF4',
    'text-primary': '#3B3330', 'text-secondary': '#5F534B', 'text-muted': '#71645B',
  } } },
  // Dark mode is a soft graphite gray with tight layers; only the text stays warm.
  dark: { gray: { anchors: {
    'surface-0': '#242423', 'surface-1': '#282827', 'surface-2': '#2C2C2B', 'surface-3': '#30302F',
    'text-primary': '#F7EFE1', 'text-secondary': '#DCCFBC', 'text-muted': '#B7A892',
  } } },
} satisfies Parameters<typeof makeColors>[0];

// The base assistant style keeps the page color.
type MsgKey = 'bg-user-message' | 'text-user-message' | 'text-assistant-message';
export const MESSAGE_COLORS = {
  light: {
    'bg-user-message': '#E3EDD2', 'text-user-message': '#2F3528',
    'text-assistant-message': '#3B3330',
  },
  dark: {
    'bg-user-message': '#33412B', 'text-user-message': '#EDF3E2',
    'text-assistant-message': '#F7EFE1',
  },
} satisfies Record<'light' | 'dark', Record<MsgKey, `#${string}`>>;

// Matcha line that reads on the green paper in both modes.
const USER_BORDER = '#7F9A5E';

export const STYLE = {
  Text: { fontFamily: ['sans'] },
  Heading: { fontFamily: ['serif'], fontWeight: 'bold', letterSpacing: 0.5 },
  // A compact matcha note with uneven corners.
  UserMessage: {
    color: 'text-user-message', backgroundColor: 'bg-user-message', borderColor: USER_BORDER,
    borderWidth: 1, radius: [4, 10, 6, 12], paddingX: 12, paddingY: 7,
    shadow: { y: 1, blur: 3, color: '#2A211C1A' },
  },
  AssistantMessage: { color: 'text-assistant-message' },
  ToolUse: {
    color: 'text-secondary', fontFamily: ['sans'], backgroundColor: 'surface-1', borderColor: 'border',
    borderWidth: 1, radius: 4, paddingX: 5, paddingY: 0,
  },
} as const satisfies ThemeStyle;

export const FINAL_FRAME = {
  borderStyle: 'round', borderColor: 'border-stronger', backgroundColor: 'surface-2',
  paddingX: 'xl', paddingY: 'lg',
} as const satisfies BoxProps;

export const SOUND = {
  ambience: { reverb: 0.2, layers: [
    { wave: 'brown', drone: true, gain: 0.10, filter: { type: 'lowpass', hz: 380 } },
    { wave: 'triangle', notes: ['C3', 'G3'], drone: true, gain: 0.04,
      filter: { type: 'lowpass', hz: 700, to: 500 }, tremolo: { hz: 0.07, depth: 0.5 } },
    { wave: 'crackle', scatter: 0.25, gain: 0.03, filter: { type: 'highpass', hz: 2500 }, attack: 0.002, release: 0.05 },
    { wave: 'bell', notes: ['G5', 'A5', 'C6', 'D6', 'E6'], scatter: 0.04, gain: 0.05, attack: 0.01, release: 2.0, pan: 0.3 },
  ] },
  cues: {
    send: { layers: [{ wave: 'sine', notes: ['E5', 'A5'], step: 0.07, gain: 0.18, attack: 0.004, release: 0.25 }] },
    done: { layers: [{ wave: 'bell', notes: ['A4', 'C5', 'E5'], step: 0.14, gain: 0.16, attack: 0.005, release: 1.1 }], reverb: 0.15 },
  },
} satisfies ThemeSound;

export function buildColors(): { colors: ThemeColors; problems: readonly string[] } {
  const { theme, problems } = makeColors(COLOR_DEFINITION);
  return { colors: { ...theme, inputs: {
    ...theme.inputs,
    light: { ...theme.inputs.light, ...MESSAGE_COLORS.light },
    dark: { ...theme.inputs.dark, ...MESSAGE_COLORS.dark },
  } }, problems };
}

export function lookTiers(colors: ThemeColors): readonly ThemeSetArgs[] {
  return [{ colors, style: STYLE, sound: SOUND }, { colors, style: STYLE }, { colors }];
}

export function contrastRatio(a: string, b: string): number {
  function luminance(hex: string): number {
    const channels = [1, 3, 5].map(start => {
      const value = parseInt(hex.slice(start, start + 2), 16) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
  }
  const left = luminance(a), right = luminance(b);
  return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
}
