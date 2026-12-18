import { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Pencil, Pin, PinOff } from 'lucide-react';

export function ChatActionsMenu({ x, y, pinned, rename, togglePin, close }: {
  x: number;
  y: number;
  pinned: boolean;
  rename(): void;
  togglePin(): void;
  close(restoreFocus?: boolean): void;
}) {
  const menu = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    const margin = 8;
    element.style.left = Math.max(margin, Math.min(x, window.innerWidth - element.offsetWidth - margin)) + 'px';
    element.style.top = Math.max(margin, Math.min(y, window.innerHeight - element.offsetHeight - margin)) + 'px';
    element.querySelector('button')?.focus();
  }, [x, y]);

  useEffect(() => {
    function dismiss(event: Event) {
      if (!menu.current?.contains(event.target as Node)) close();
    }
    const dismissForWindow = () => close();
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('resize', dismissForWindow);
    window.addEventListener('scroll', dismiss, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('resize', dismissForWindow);
      window.removeEventListener('scroll', dismiss, true);
    };
  }, [close]);

  return createPortal(<div className="chat-actions-menu" role="menu" aria-label="Ações da conversa" ref={menu}
    onKeyDown={(event) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        event.preventDefault();
        close(true);
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const items = Array.from(menu.current?.querySelectorAll('button') ?? []);
      const selected = items.indexOf(document.activeElement as HTMLButtonElement);
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 :
        (selected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[index]?.focus();
    }}>
    <button type="button" role="menuitem" onClick={rename}><Pencil size={15}/> Renomear</button>
    <button type="button" role="menuitem" onClick={togglePin}>{pinned ? <PinOff size={15}/> : <Pin size={15}/>}
      {pinned ? 'Desafixar' : 'Fixar'}
    </button>
  </div>, document.body);
}
