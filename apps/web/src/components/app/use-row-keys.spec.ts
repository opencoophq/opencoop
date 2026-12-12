import { visibleRow } from './use-row-keys';

const row = (index: number, visible: boolean) => {
  const el = document.createElement('div');
  el.setAttribute('data-inspect-row', '');
  el.setAttribute('data-row-index', String(index));
  el.getClientRects = () => (visible ? [{ width: 10, height: 10 }] : []) as unknown as DOMRectList;
  return el;
};

describe('visibleRow', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('skips a hidden copy of the row that comes first in the DOM', () => {
    const hiddenPhoneRow = row(2, false);
    const desktopRow = row(2, true);
    document.body.append(hiddenPhoneRow, row(1, true), desktopRow);
    expect(visibleRow(2)).toBe(desktopRow);
  });

  it('returns null when no copy of the row is rendered', () => {
    document.body.append(row(0, false));
    expect(visibleRow(0)).toBeNull();
    expect(visibleRow(5)).toBeNull();
  });
});
