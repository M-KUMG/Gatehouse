import { attachDrop } from './droplight';
import { t, uiAttribute, uiText } from './i18n';
import { loadPartCatalog, type PartCatalog, type PartPreset } from './partpresets';
import { searchNamed } from './partsearch';
import type { PartType } from './parts';

/** Search stays local to the bottom of the editor. Focus remains in the search field. */
export function partPresetSearch(type: PartType, catalog: PartCatalog, current: string | undefined,
  apply: (preset: PartPreset) => boolean): HTMLDivElement {
  const row = document.createElement('div');
  row.className = 'part-preset-search';

  const input = document.createElement('input');
  input.type = 'search';
  input.spellcheck = false;
  input.autocomplete = 'off';
  const { label } = catalog;
  const params = { family: () => t(label) };
  const listId = `${type.id}-preset-options`;
  input.setAttribute('role', 'combobox');
  uiAttribute(input, 'aria-label', 'Search {family} presets', params);
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', listId);
  uiAttribute(input, 'placeholder', current ? '{name}' : 'Search {family} presets', current ? { name: current } : params);

  const fold = document.createElement('div');
  fold.className = 'part-preset-fold';
  const inner = document.createElement('div');
  const list = document.createElement('div');
  list.className = 'part-preset-options';
  list.id = listId;
  list.setAttribute('role', 'listbox');
  uiAttribute(list, 'aria-label', '{family} presets', params);
  const status = document.createElement('div');
  status.className = 'part-preset-status';
  status.setAttribute('role', 'status');
  inner.append(list, status);
  fold.append(inner);
  row.append(input, fold);

  const drop = attachDrop(list, '.gs-item', { manual: true });
  let presets: PartPreset[] | undefined;
  let matches: PartPreset[] = [];
  let active = -1;
  let open = false;
  let loading = false;

  const highlight = (index: number): void => {
    const previous = list.children[active];
    if (previous instanceof HTMLElement) previous.classList.remove('active');
    active = index;
    const option = index >= 0 ? list.children[index] as HTMLElement : null;
    option?.classList.add('active');
    if (option) input.setAttribute('aria-activedescendant', option.id);
    else input.removeAttribute('aria-activedescendant');
    drop.moveTo(option);
  };

  const setOpen = (next: boolean): void => {
    open = next;
    input.setAttribute('aria-expanded', String(next));
    fold.classList.toggle('open', next);
    fold.inert = !next;
    if (!next) highlight(-1);
  };

  const choose = (preset: PartPreset): void => {
    if (!apply(preset)) return;
    current = preset.name;
    input.value = '';
    uiAttribute(input, 'placeholder', '{name}', { name: preset.name });
    setOpen(false);
  };

  const render = (): void => {
    highlight(-1);
    matches = presets ? searchNamed(presets, input.value) : [];
    const options = matches.map((preset, index) => {
      const option = document.createElement('div');
      option.className = 'gs-item';
      option.id = `${listId}-${index}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(current === preset.name));
      option.textContent = preset.name;
      const hint = document.createElement('span');
      hint.className = 'part-preset-hint';
      hint.textContent = preset.hint;
      option.append(hint);
      option.addEventListener('pointerenter', () => highlight(index));
      option.addEventListener('mousedown', (event) => event.preventDefault());
      option.addEventListener('click', () => choose(preset));
      return option;
    });
    list.replaceChildren(...options);
    const message = loading ? 'Loading presets…' : !presets ? 'Presets are unavailable. Search again to retry.'
      : matches.length === 0 ? 'No matching {family} presets.' : '';
    uiText(status, message, params);
    status.hidden = message === '';
  };

  const show = (): void => {
    setOpen(true);
    if (presets || loading) {
      render();
      return;
    }
    loading = true;
    render();
    void loadPartCatalog(type, catalog).then((data) => { presets = data; }, () => undefined).finally(() => {
      loading = false;
      if (open) render();
    });
  };

  setOpen(false);
  input.addEventListener('focus', show);
  input.addEventListener('click', () => { if (!open) show(); });
  input.addEventListener('input', show);
  input.addEventListener('blur', () => setOpen(false));
  input.addEventListener('keydown', (event) => {
    const key = event.key;
    if (key === 'Escape' && open) setOpen(false);
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!open) show();
      if (matches.length) {
        const next = key === 'ArrowDown' ? Math.min(active + 1, matches.length - 1)
          : active < 0 ? matches.length - 1 : Math.max(0, active - 1);
        highlight(next);
        list.children[next]?.scrollIntoView({ block: 'nearest' });
      }
    } else if (key === 'Enter' && open && matches.length) choose(matches[Math.max(active, 0)]);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  return row;
}
