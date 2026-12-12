import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { modalPanelOpen, useFocusTrap } from './use-focus-trap';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
let setOpen: (open: boolean) => void = () => {};

function Panel() {
  const [open, set] = useState(false);
  const [el, setEl] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setOpen = set;
  }, [set]);
  useFocusTrap(el, open);
  return (
    <>
      <button id="opener">open</button>
      <aside ref={setEl}>
        <a href="#a" id="first">
          first
        </a>
        <button id="middle">middle</button>
        <button id="last">last</button>
      </aside>
      <button id="outside">outside</button>
    </>
  );
}

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const tab = (shiftKey = false) =>
  document.activeElement!.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }),
  );

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Panel />));
  byId('opener').focus();
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('useFocusTrap', () => {
  it('moves focus into the panel when it opens', () => {
    act(() => setOpen(true));
    expect(document.activeElement).toBe(byId('first'));
  });

  it('wraps Tab from the last item and Shift+Tab from the first', () => {
    act(() => setOpen(true));
    byId('last').focus();
    const forward = tab();
    expect(forward).toBe(false); // default prevented
    expect(document.activeElement).toBe(byId('first'));
    tab(true);
    expect(document.activeElement).toBe(byId('last'));
  });

  it('pulls focus back in when it sits outside the panel', () => {
    act(() => setOpen(true));
    byId('outside').focus();
    tab();
    expect(document.activeElement).toBe(byId('first'));
  });

  it('marks the panel as modal while open, so global shortcuts stand down', () => {
    expect(modalPanelOpen()).toBe(false);
    act(() => setOpen(true));
    expect(modalPanelOpen()).toBe(true);
    act(() => setOpen(false));
    expect(modalPanelOpen()).toBe(false);
  });

  it('returns focus to the opener when it closes', () => {
    act(() => setOpen(true));
    act(() => setOpen(false));
    expect(document.activeElement).toBe(byId('opener'));
  });

  it('does nothing while inactive', () => {
    byId('last').focus();
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe(byId('last'));
  });
});
