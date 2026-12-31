import type { Call } from './Call';

export interface ShowOptions {
  /** The name to show for a user ID. */
  name?: (userId: string) => string;
}

/**
 * The simple grid of `showIn()`. Change the look with CSS: `.aw-call`,
 * `.aw-call-person` (with `data-user`, `data-speaking`, `data-muted`) and `.aw-call-name`.
 */
export class Tiles {
  private _grid = document.createElement('div');
  private _tiles = new Map<string, { box: HTMLElement; name: HTMLElement }>();

  constructor(private _call: Call, parent: HTMLElement, private _options: ShowOptions) {
    this._grid.className = 'aw-call';
    this._grid.style.cssText = 'display:grid;gap:8px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))';
    parent.append(this._grid);
  }

  update(): void {
    const call = this._call;
    const shown = Object.keys(call.people).filter((id) => call.people[id] === 'in' || call.people[id] === 'ringing');
    // The own picture comes last.
    shown.sort((a, b) => Number(a === call.me) - Number(b === call.me));
    for (const [id, tile] of this._tiles) {
      if (!shown.includes(id)) {
        tile.box.remove();
        this._tiles.delete(id);
      }
    }
    shown.forEach((id, i) => {
      const { box, name } = this._tiles.get(id) ?? this._add(id);
      if (this._grid.children[i] !== box) this._grid.insertBefore(box, this._grid.children[i] ?? null);
      const muted = call.people[id] === 'in' && call.isMuted(id);
      box.toggleAttribute('data-muted', muted);
      name.textContent = (this._options.name?.(id) ?? id) + (call.people[id] === 'ringing' ? ' …' : muted ? ' 🔇' : '');
      const video = call.videoOf(id);
      const old = box.querySelector('video');
      if (old !== video) {
        old?.remove();
        if (video) {
          video.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:cover' + (id === call.me ? ';transform:scaleX(-1)' : '');
          box.prepend(video);
          void video.play?.()?.catch(() => { /* plays by itself later */ });
        }
      }
    });
  }

  private _add(id: string) {
    const box = document.createElement('div');
    box.className = 'aw-call-person';
    box.dataset.user = id;
    box.style.cssText = 'position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:10px;background:#111827';
    const name = document.createElement('span');
    name.className = 'aw-call-name';
    name.style.cssText = 'position:absolute;left:8px;bottom:8px;padding:2px 8px;border-radius:6px;background:rgba(0,0,0,.65);color:#fff;font:14px system-ui,sans-serif';
    box.append(name);
    const tile = { box, name };
    this._tiles.set(id, tile);
    return tile;
  }

  speaking(ids: string[]): void {
    for (const [id, { box }] of this._tiles) {
      const on = ids.includes(id);
      box.toggleAttribute('data-speaking', on);
      box.style.boxShadow = on ? 'inset 0 0 0 3px #10b981' : '';
    }
  }

  remove(): void {
    this._grid.remove();
  }
}
