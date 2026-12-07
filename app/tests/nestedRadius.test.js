// Tests for nestedRadius (shared/theme.js): the concentric-corner rule used
// wherever a rounded control sits inside a rounded card or sheet.
import { nestedRadius, radii } from '../theme';

describe('nestedRadius', () => {
  it('subtracts padding for small insets (concentric corners)', () => {
    expect(nestedRadius(12, 4, 12)).toBe(8);
  });

  it('counts the container border as part of the inset', () => {
    // 12 outer, 1px border + 4 padding → 7, not 8.
    expect(nestedRadius(12, 1 + 4, 12)).toBe(7);
  });

  it('never drops below half the outer radius', () => {
    for (let inset = 0; inset <= 60; inset += 1) {
      expect(nestedRadius(12, inset, 12)).toBeGreaterThanOrEqual(6);
    }
  });

  it("eases back to the child's own radius at twice the outer radius", () => {
    expect(nestedRadius(12, 24, 12)).toBe(12);
    expect(nestedRadius(12, 40, 12)).toBe(12);
  });

  it('gives the values used across the app', () => {
    expect(nestedRadius(radii.sm, 17)).toBe(10); // sm card, 1px border + 16 padding
    expect(nestedRadius(radii.sm, 24)).toBe(13); // sm sheet, 24 padding
    expect(nestedRadius(radii.lg, 24)).toBe(12); // lg card/dialog, 24 padding
    expect(nestedRadius(radii.lg, 25)).toBe(12); // lg card, 1px border + 24 padding
  });
});
