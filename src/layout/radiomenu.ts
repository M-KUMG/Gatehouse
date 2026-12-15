import { closeWhenPointerLeaves, setBarMenuOpen } from '../barmenu';
import { attachDrop } from '../droplight';
import { uiAttribute, uiText } from '../i18n';

interface Choice<Id extends string> {
  id: Id;
  label: string;
  hint?: string;
  lang?: string;
}

export function createRadioMenu<Id extends string>(className: string, label: string, hint: string,
  choices: readonly Choice<Id>[], current: () => Id, select: (id: Id) => void,
  onChange: (listener: () => void) => void): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = `windows-menu ${className}`;

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'file-button file-menu-button';
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  uiText(button, label);
  uiAttribute(button, 'title', hint);

  const menu = document.createElement('div');
  menu.className = 'windows-menu-list';
  menu.setAttribute('role', 'menu');
  uiAttribute(menu, 'aria-label', label);
  menu.hidden = true;

  const items = choices.map(({ id, label, hint, lang }) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'windows-menu-item';
    item.setAttribute('role', 'menuitemradio');
    if (lang) {
      item.lang = lang;
      item.textContent = label;
    } else uiText(item, label);
    if (hint) uiAttribute(item, 'title', hint);
    item.addEventListener('click', () => {
      select(id);
      button.focus();
      setOpen(false);
    });
    return item;
  });
  menu.append(...items);
  attachDrop(menu, '.windows-menu-item');

  const refresh = (): void => {
    items.forEach((item, index) => item.setAttribute('aria-checked', String(choices[index].id === current())));
  };
  onChange(refresh);
  refresh();

  const cancelLeave = closeWhenPointerLeaves(wrap, () => !menu.hidden, () => setOpen(false));
  function setOpen(open: boolean): void {
    cancelLeave();
    if (!open && menu.contains(document.activeElement)) button.focus();
    menu.hidden = !open;
    button.classList.toggle('active', open);
    button.setAttribute('aria-expanded', String(open));
    setBarMenuOpen(wrap, menu, open);
    if (open) document.addEventListener('pointerdown', onOutside, true);
    else document.removeEventListener('pointerdown', onOutside, true);
  }
  const onOutside = (event: PointerEvent): void => {
    if (!(event.target instanceof Node && wrap.contains(event.target))) setOpen(false);
  };
  wrap.addEventListener('focusout', (event) => {
    if (!menu.hidden && !(event.relatedTarget instanceof Node && wrap.contains(event.relatedTarget))) setOpen(false);
  });
  wrap.addEventListener('keydown', (event) => {
    const { key } = event;
    if (key === 'Escape' && !menu.hidden) {
      setOpen(false);
      button.focus();
    } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'Home' || key === 'End') {
      const active = items.findIndex((item) => item === document.activeElement);
      setOpen(true);
      const start = key === 'End' || key === 'ArrowUp' ? items.length - 1 : 0;
      const step = key === 'ArrowUp' ? -1 : 1;
      const next = active < 0 || key === 'Home' || key === 'End' ? start : (active + step + items.length) % items.length;
      items[next]?.focus();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });
  button.addEventListener('click', () => setOpen(menu.hidden));
  wrap.append(button, menu);
  return wrap;
}
