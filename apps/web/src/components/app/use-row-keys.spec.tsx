import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MODAL_PANEL_ATTR } from './use-focus-trap';
import { useRowKeys, visibleRow } from './use-row-keys';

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

describe('useRowKeys', () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const select = jest.fn();
  let root: Root;
  let host: HTMLDivElement;

  function Table() {
    useRowKeys(['a', 'b', 'c'], 0, select);
    return null;
  }

  beforeEach(() => {
    select.mockReset();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Table />));
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.innerHTML = '';
  });

  const press = (key: string) =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

  it('J moves to the next row', () => {
    press('j');
    expect(select).toHaveBeenCalledWith(1);
  });

  it('J and K do nothing while a modal drawer or inspector is open', () => {
    const drawer = document.createElement('aside');
    drawer.setAttribute(MODAL_PANEL_ATTR, '');
    document.body.append(drawer);
    press('j');
    press('k');
    expect(select).not.toHaveBeenCalled();
  });
});
