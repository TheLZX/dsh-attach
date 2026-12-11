import assert from 'node:assert/strict';
import test from 'node:test';

import { accent, currentTheme, panelBg, setTheme, themeForBackground } from '../lib/client/theme.js';

test('light is the default and uses dark foreground colours', () => {
  setTheme('light');
  assert.equal(currentTheme(), 'light');
  assert.match(accent('x'), /38;5;25m/);
  assert.match(panelBg('x'), /48;5;254m/);
});

test('dark can be selected explicitly', () => {
  setTheme('dark');
  assert.equal(currentTheme(), 'dark');
  assert.match(accent('x'), /38;5;111m/);
  assert.match(panelBg('x'), /48;5;235m/);
  setTheme('light');
});

test('auto picks the palette that contrasts with the reported background', () => {
  assert.equal(themeForBackground({ r: 13, g: 13, b: 13 }), 'dark');
  assert.equal(themeForBackground({ r: 30, g: 30, b: 46 }), 'dark');
  assert.equal(themeForBackground({ r: 255, g: 255, b: 255 }), 'light');
  assert.equal(themeForBackground({ r: 250, g: 250, b: 240 }), 'light');
  assert.equal(themeForBackground(undefined), 'light');
});
