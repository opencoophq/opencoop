import { sepaId, sepaText } from './sepa-text';

describe('sepaText', () => {
  it('strips diacritics', () => {
    expect(sepaText('Zonnecoöperatie Élise Müller', 70)).toBe('Zonnecooperatie Elise Muller');
  });

  it('transliterates ligatures and sharp s', () => {
    expect(sepaText('Straße Ærø Œuvre Søren', 70)).toBe('Strasse AEro OEuvre Soren');
  });

  it('turns & into + and typographic apostrophes into plain ones', () => {
    expect(sepaText('Peeters & Zonen O’Brien', 70)).toBe("Peeters + Zonen O'Brien");
  });

  it('keeps the SEPA basic Latin set', () => {
    const allowed = "abc XYZ 019 / - ? : ( ) . , ' +";
    expect(sepaText(allowed, 70)).toBe(allowed);
  });

  it('turns everything else into a space, then collapses and trims', () => {
    expect(sepaText('  a_b<c>"d"  €5;  ', 70)).toBe('a b c d 5');
    expect(sepaText('名前', 70)).toBe('');
  });

  it('truncates to the maximum length without a trailing space', () => {
    expect(sepaText('abcde fghij', 6)).toBe('abcde');
    expect(sepaText('x'.repeat(200), 140)).toHaveLength(140);
  });

  it('returns an empty string for null and undefined', () => {
    expect(sepaText(null, 10)).toBe('');
    expect(sepaText(undefined, 10)).toBe('');
  });
});

describe('sepaId', () => {
  it('keeps letters, digits and hyphens', () => {
    expect(sepaId('DIV2025-42')).toBe('DIV2025-42');
  });

  it('drops every other character, including slashes', () => {
    expect(sepaId('/OC//DIV 2025_é/')).toBe('OCDIV2025');
  });

  it('truncates to 35 characters', () => {
    expect(sepaId('A'.repeat(50))).toHaveLength(35);
  });

  it('throws when nothing is left', () => {
    expect(() => sepaId('///')).toThrow();
  });
});
