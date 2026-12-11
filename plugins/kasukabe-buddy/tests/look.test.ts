import { expect, test } from 'claude-code/testing';
import { COLOR_DEFINITION, FINAL_FRAME, MESSAGE_COLORS, SOUND, STYLE, buildColors, contrastRatio, lookTiers } from '../hooks/look';
import { checkColors, makeColors } from '../hooks/make-colors.js';

test('Desktop paints the colors', () => {
  const { colors, problems } = buildColors();
  expect(problems.filter(line => line.startsWith("Desktop won't paint"))).toEqual([]);
  expect(colors.id).toBe('kasukabe-buddy');
  expect(colors.label).toBe('春日部・白天與傍晚');
  expect(COLOR_DEFINITION.roles.accent).toBe('#6FB7E9');
  expect(COLOR_DEFINITION.roles.danger).toBe('#D7332F');
});
test('dark mode is a soft graphite gray, lighter than Claude\'s near-black', () => {
  // gray-800 is the lightest of Claude's own dark layers (surface-3).
  const stockTop = makeColors({ label: 'stock', roles: COLOR_DEFINITION.roles }).theme.inputs.dark?.['gray-800'];
  expect(stockTop).toBeDefined();
  const page = COLOR_DEFINITION.dark.gray.anchors;
  const layers = [page['surface-0'], page['surface-1'], page['surface-2'], page['surface-3']];
  for (const hex of layers) {
    const [r, g, b] = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16));
    // Gray, not brown or blue: the channels stay within 2 of each other.
    expect(Math.max(r!, g!, b!) - Math.min(r!, g!, b!), hex).toBeLessThanOrEqual(2);
  }
  // Each raised layer is a little lighter than the one under it.
  for (let i = 1; i < layers.length; i++) {
    expect(contrastRatio(layers[i]!, '#000000')).toBeGreaterThan(contrastRatio(layers[i - 1]!, '#000000'));
  }
  // Even the page sits above Claude's lightest dark layer.
  expect(contrastRatio(page['surface-0'], '#000000')).toBeGreaterThan(contrastRatio(stockTop!, '#000000'));
});
test('every color name is one the design system knows', () => {
  expect(checkColors(buildColors().colors).filter(line => line.includes("isn't a theme color name"))).toEqual([]);
});
test('both modes carry the three message colors, none a reply background', () => {
  const colors = buildColors().colors;
  for (const mode of ['light', 'dark'] as const) {
    expect(Object.keys(MESSAGE_COLORS[mode]).sort()).toEqual(['bg-user-message', 'text-assistant-message', 'text-user-message']);
    expect(colors.inputs[mode]?.['bg-assistant-message']).toBeUndefined();
    for (const [key, color] of Object.entries(MESSAGE_COLORS[mode])) expect(colors.inputs[mode]?.[key]).toBe(color);
  }
});
test('message words are easy to read in both modes', () => {
  for (const mode of ['light', 'dark'] as const) {
    const colors = MESSAGE_COLORS[mode];
    expect(contrastRatio(colors['text-user-message'], colors['bg-user-message'])).toBeGreaterThanOrEqual(7);
    const page = COLOR_DEFINITION[mode].gray.anchors;
    for (const surface of ['surface-0', 'surface-1', 'surface-2'] as const) {
      expect(contrastRatio(colors['text-assistant-message'], page[surface])).toBeGreaterThanOrEqual(7);
    }
  }
});
test('replies are plain words on the page, with no box', () => {
  expect(STYLE.AssistantMessage).toEqual({ color: 'text-assistant-message' });
});
test('the final reply frame has a rounded border, paper background and generous padding', () => {
  expect(FINAL_FRAME).toEqual({
    borderStyle: 'round', borderColor: 'border-stronger', backgroundColor: 'surface-2',
    paddingX: 'xl', paddingY: 'lg',
  });
});
test('the user note is a compact matcha bubble', () => {
  const user = STYLE.UserMessage;
  expect('rotate' in user).toBe(false);
  expect('fill' in user).toBe(false);
  expect(user.backgroundColor).toBe('bg-user-message');
  expect(user.borderWidth).toBe(1);
  expect(user.paddingX).toBeLessThanOrEqual(12);
  expect(user.paddingY).toBeLessThanOrEqual(8);
  expect(Math.max(...user.radius)).toBeLessThanOrEqual(12);
  expect(user.shadow.blur).toBeLessThanOrEqual(4);
});
test('body text stays readable and scalable', () => {
  expect(STYLE.Text.fontFamily).toEqual(['sans']);
  for (const rule of [STYLE.Text, STYLE.Heading]) {
    expect('fontSize' in rule).toBe(false);
    expect('lineHeight' in rule).toBe(false);
  }
  expect(STYLE.Heading.fontFamily).toEqual(['serif']);
});
test('compact tool rows still sit on an opaque color', () => {
  expect(STYLE.ToolUse.backgroundColor).toBe('surface-1');
  expect(STYLE.ToolUse.fontFamily).toEqual(['sans']);
  expect(STYLE.ToolUse.paddingX).toBeLessThanOrEqual(8);
  expect(STYLE.ToolUse.paddingY).toBeLessThanOrEqual(3);
  expect(STYLE.ToolUse.radius).toBeLessThanOrEqual(6);
});
test('style values sit in their ranges', () => {
  function check(value: unknown, key = ''): void {
    if (Array.isArray(value)) { for (const item of value) check(item, key); return; }
    if (value !== null && typeof value === 'object') {
      for (const [childKey, child] of Object.entries(value)) check(child, childKey);
    } else if (typeof value === 'number') {
      expect(Number.isFinite(value), key).toBe(true);
      if (key.startsWith('padding')) { expect(value).toBeGreaterThanOrEqual(0); expect(value).toBeLessThanOrEqual(48); }
      if (key === 'radius') { expect(value).toBeGreaterThanOrEqual(0); expect(value).toBeLessThanOrEqual(64); }
      if (key === 'borderWidth') { expect(value).toBeGreaterThanOrEqual(0); expect(value).toBeLessThanOrEqual(8); }
      if (key === 'blur') { expect(value).toBeGreaterThanOrEqual(0); expect(value).toBeLessThanOrEqual(32); }
      if (key === 'x' || key === 'y') { expect(value).toBeGreaterThanOrEqual(-16); expect(value).toBeLessThanOrEqual(16); }
      if (key === 'letterSpacing') { expect(value).toBeGreaterThanOrEqual(-1); expect(value).toBeLessThanOrEqual(4); }
    }
  }
  check(STYLE);
});
test('the evening sound stays quiet', () => {
  expect(SOUND.ambience.layers.length).toBeLessThanOrEqual(4);
  expect(SOUND.ambience.reverb).toBeLessThanOrEqual(0.3);
  for (const layer of SOUND.ambience.layers) {
    expect(layer.gain).toBeLessThanOrEqual(0.12);
    if ('scatter' in layer) expect(layer.scatter).toBeLessThanOrEqual(0.5);
    if ('release' in layer) expect(layer.release).toBeLessThanOrEqual(2.5);
  }
  expect(Object.keys(SOUND.cues).sort()).toEqual(['done', 'send']);
});
test('the look degrades in three tiers', () => {
  const { colors } = buildColors();
  const tiers = lookTiers(colors);
  expect(tiers.length).toBe(3);
  expect(tiers[0]).toEqual({ colors, style: STYLE, sound: SOUND });
  expect(tiers[1]).toEqual({ colors, style: STYLE });
  expect(tiers[2]).toEqual({ colors });
  for (const tier of tiers) {
    expect(tier.colors).toBe(colors);
    expect('backdrop' in tier).toBe(false);
    expect('overrideColorScheme' in tier).toBe(false);
  }
});
test('contrastRatio matches WCAG for known pairs', () => {
  expect(Math.abs(contrastRatio('#3B3330', '#FFFCF4') - 12.03)).toBeLessThan(0.005);
  expect(contrastRatio('#000000', '#FFFFFF')).toBe(21);
  expect(contrastRatio('#FFFFFF', '#000000')).toBe(21);
  expect(contrastRatio('#777777', '#777777')).toBe(1);
});
