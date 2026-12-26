/**
 * The "Up now" list: the accessible, text version of the sky. Rows are
 * keyed and reused, so the list can refresh every second without losing
 * focus or scroll position.
 */
import { compassPoint } from '../astro/coordinates';
import { type SkyObject, matchesQuery, sortForList } from '../app/objects';
import { byIdOf, h, setText } from './dom';

const KIND_COLORS: Record<string, string> = {
  satellite: '#9fe0ff',
  moon: '#f4f2e8',
  sun: '#ffe7b0',
  planet: '#ffd9a8',
  star: '#dfe6ff',
};

export class ObjectList {
  private readonly list = byIdOf('object-list', HTMLUListElement);
  private readonly search = byIdOf('search', HTMLInputElement);
  private filter: 'up' | 'all' = 'up';
  private rows = new Map<
    string,
    { li: HTMLLIElement; name: HTMLElement; status: HTMLElement; pos: HTMLElement }
  >();
  private latest: readonly SkyObject[] = [];

  constructor(private readonly onSelect: (key: string) => void) {
    this.search.addEventListener('input', () => {
      this.render(this.latest);
    });
    document.querySelectorAll<HTMLButtonElement>('.filter').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.filter = btn.dataset.filter === 'all' ? 'all' : 'up';
        document.querySelectorAll('.filter').forEach((b) => {
          b.setAttribute('aria-pressed', String(b === btn));
        });
        this.render(this.latest);
      });
    });
  }

  render(objects: readonly SkyObject[]): void {
    this.latest = objects;
    const query = this.search.value;
    // A search looks everywhere, so "Jupiter" is found even below the horizon.
    const shown = sortForList(objects).filter(
      (o) => matchesQuery(o, query) && (query.trim() !== '' || this.filter === 'all' || o.alt > 0),
    );
    const limited = shown.slice(0, 80);
    const keep = new Set(limited.map((o) => o.key));
    for (const [key, row] of this.rows) {
      if (!keep.has(key)) {
        row.li.remove();
        this.rows.delete(key);
      }
    }
    limited.forEach((o, index) => {
      let row = this.rows.get(o.key);
      if (!row) {
        const name = h('span', { className: 'obj-name' });
        const status = h('span', { className: 'obj-status' });
        const pos = h('span', { className: 'obj-pos' });
        const dot = h('i');
        dot.style.setProperty('--c', KIND_COLORS[o.kind] ?? '#fff');
        const btn = h(
          'button',
          { type: 'button' },
          h('span', { className: 'obj-icon' }, dot),
          h('span', {}, name, status),
          pos,
        );
        btn.addEventListener('click', () => {
          this.onSelect(o.key);
        });
        const li = h('li', {}, btn);
        row = { li, name, status, pos };
        this.rows.set(o.key, row);
      }
      setText(row.name, o.name);
      setText(row.status, o.status);
      setText(row.pos, '');
      row.pos.append(h('b', {}, `${Math.round(o.alt)}°`), compassPoint(o.az));
      // Keep DOM order in sync with sort order.
      if (this.list.children[index] !== row.li)
        this.list.insertBefore(row.li, this.list.children[index] ?? null);
    });
  }

  /** Rows for the platform's Markdown export, so it hands over the whole list. */
  exportRows(): Record<string, string>[] {
    return sortForList(this.latest).map((o) => ({
      Name: o.name,
      Type: o.kind,
      Altitude: `${Math.round(o.alt)}°`,
      Direction: compassPoint(o.az),
      Status: o.status,
    }));
  }
}
