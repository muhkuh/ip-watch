import { ChangeDetectionStrategy, Component, computed, ElementRef, inject, signal, viewChild, ViewEncapsulation } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { FCanvasComponent, FCanvasChangeEvent, FFlowModule, FMoveNodesEvent } from '@foblex/flow';

import { safeGetItem, safeRemoveItem, safeSetItem } from '../../utils/storage';
import {
  buildVisualization, FIXTURE_TIME, Link, LinkStatus, Locale, Mapping,
  outletName, OUTLETS, Point, ROOMS, roomLabel, sourceLabels, statusLabels, View
} from './visualization-model';
import { VisualizationDemoState } from './visualization-demo-state';
import { visualizationText } from './visualization-text';

const LAYOUT_KEY = 'ip-watch-visualization-demo-layout-v1';
const PORT_ROW_WIDTH = 880;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 1.8;
const MAX_POSITION = 5000;

function isPosition(point: unknown): point is Point {
  if (!point || typeof point !== 'object' || !('x' in point) || !('y' in point)) return false;
  const { x, y } = point;
  return typeof x === 'number' && Math.abs(x) <= MAX_POSITION
    && typeof y === 'number' && Math.abs(y) <= MAX_POSITION;
}

function readLayout(): Record<string, Point> {
  try {
    const stored: unknown = JSON.parse(safeGetItem(LAYOUT_KEY) ?? '{}');
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
    return Object.fromEntries(Object.entries(stored).filter(([, point]) => isPosition(point)));
  } catch {
    return {};
  }
}

@Component({
  selector: 'app-network-visualization',
  standalone: true,
  imports: [RouterLink, RouterLinkActive, FormsModule, FFlowModule],
  templateUrl: './network-visualization.component.html',
  styleUrl: './network-visualization.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None
})
export class NetworkVisualizationComponent {
  private readonly canvas = viewChild(FCanvasComponent);
  private readonly viewport = viewChild.required<ElementRef<HTMLElement>>('viewport');
  private readonly layout = signal(readLayout());
  private readonly demo = inject(VisualizationDemoState);
  private fitPending = true;

  protected readonly view: View = inject(ActivatedRoute).snapshot.data['view'];
  protected readonly isTopology = this.view === 'topology';
  protected readonly locale: Locale = safeGetItem('ip-watch-locale-v1') === 'de' ? 'de' : 'en';
  protected readonly text = visualizationText[this.locale];
  protected readonly statuses = statusLabels[this.locale];
  protected readonly sources = sourceLabels[this.locale];
  protected readonly fixtureTime = FIXTURE_TIME;
  protected readonly outlets = OUTLETS.map((number) => ({ number, label: outletName(this.locale, number) }));
  protected readonly rooms = ROOMS.map((room) => ({
    ...room, position: { x: room.x, y: 481 }, label: roomLabel(this.locale, room.index)
  }));
  protected readonly roomSize = { width: 298, height: this.isTopology ? 228 : 104 };
  protected readonly legend: LinkStatus[] = this.isTopology
    ? ['active', 'inactive', 'stale', 'unknown']
    : ['active', 'inactive', 'stale', 'unknown', 'unpatched', 'spare'];
  protected readonly size = this.demo.size;
  protected readonly zoom = signal(100);
  protected readonly minZoom = MIN_ZOOM;
  protected readonly maxZoom = MAX_ZOOM;
  protected readonly filter = signal('');
  protected readonly collapsed = signal(false);
  protected readonly selectedId = signal('');
  protected readonly feedback = signal<keyof typeof this.text | null>(null);
  protected readonly draft = signal<Mapping>(this.demo.mappings()[0]);
  protected readonly patchPositions = computed(() => this.demo.mappings().map((entry) => entry.position));
  protected readonly switchOptions = computed(() => Array.from({ length: this.size() - 1 }, (_, index) => index + 1));
  protected readonly graph = computed(() => buildVisualization(this.locale, this.view, this.size(), this.demo.mappings()));
  protected readonly devices = computed(() => {
    const term = this.filter().trim().toLocaleLowerCase(this.locale);
    return this.graph().devices.filter((device) =>
      device.kind !== 'client' || (!this.collapsed() && device.label.toLocaleLowerCase(this.locale).includes(term)));
  });
  protected readonly links = computed(() => {
    const visibleIds = new Set(this.devices().flatMap((device) => [device.id, ...(device.ports ?? []).map((port) => port.id)]));
    return this.graph().links.filter((link) => visibleIds.has(link.from) && visibleIds.has(link.to));
  });
  private readonly positionedDevices = computed(() => new Map(this.devices().map((device) => [
    device.id, { ...device, position: this.isTopology ? this.layout()[device.id] ?? device.position : device.position }
  ])));
  protected readonly devicePositions = computed(() => new Map(
    Array.from(this.positionedDevices(), ([id, device]) => [id, device.position])
  ));
  protected readonly ports = computed(() => this.devices().flatMap((device) => device.ports ?? []));
  protected readonly selected = computed(() =>
    [...this.devices(), ...this.ports(), ...this.links()].find((item) => item.id === this.selectedId()));
  protected readonly selectedDevice = computed(() => this.positionedDevices().get(this.selectedId()));
  protected readonly path = computed(() => {
    const id = this.selectedId();
    const related = new Set<string>();
    if (!this.selected()) return related;
    related.add(id);
    const links = this.links();
    const selectedLink = links.find((link) => link.id === id);
    const starts = this.selectedDevice()?.ports?.map((port) => port.id) ?? [id];
    const trace = (start: string, from: 'from' | 'to', to: 'from' | 'to'): void => {
      const visited = new Set<string>();
      const pending = [start];
      for (const point of pending) {
        if (visited.has(point)) continue;
        visited.add(point);
        related.add(point);
        for (const link of links.filter((entry) => entry[from] === point)) {
          related.add(link.id);
          pending.push(link[to]);
        }
      }
    };
    if (selectedLink) {
      trace(selectedLink.from, 'to', 'from');
      trace(selectedLink.to, 'from', 'to');
    } else {
      for (const start of starts) {
        trace(start, 'from', 'to');
        trace(start, 'to', 'from');
      }
    }
    if (this.isTopology && [...related].some((item) => item.startsWith('switch-'))) {
      related.add('uplink');
      related.add(`switch-${this.size()}`);
    }
    return related;
  });
  protected readonly edgeWaypoints = computed(() => {
    const anchors = new Map<string, number>();
    for (const device of this.positionedDevices().values()) {
      if (device.ports) {
        for (const [index, port] of device.ports.entries()) {
          anchors.set(port.id, device.position.x + 30 + PORT_ROW_WIDTH * (index + 0.5) / device.ports.length);
        }
      } else {
        anchors.set(device.id, device.position.x + (device.kind === 'outlet' ? 58 : 130));
      }
    }
    return new Map(this.links().map((link) => [link.id, this.waypoints(link, anchors)]));
  });

  protected readonly disableCableDrag = (): boolean => false;

  protected initViewport(): void {
    const canvas = this.canvas();
    if (!canvas || !this.fitPending) return;
    this.fitPending = false;
    const width = this.viewport().nativeElement.clientWidth;
    if (width < 560 && (!this.isTopology || !Object.keys(this.layout()).length)) {
      // Start at a readable scale on a phone. Fit remains available for the full diagram.
      const scale = 0.84;
      canvas.setScale(scale, { x: 0, y: 0 });
      canvas.transform.scaledPosition = { x: 0, y: 0 };
      this.setViewportPosition(canvas, { x: width / 2 - 442 * scale, y: 8 });
    } else {
      this.fit();
    }
  }

  protected fit(): void {
    this.canvas()?.fitToScreen({ x: 15, y: 14 }, false, true, 1);
  }

  protected updateZoom(event: FCanvasChangeEvent): void {
    this.zoom.set(Math.round(event.scale * 100));
  }

  protected changeZoom(step: number): void {
    const canvas = this.canvas();
    if (!canvas) return;
    const viewport = this.viewport().nativeElement;
    const scale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, canvas.getScale() + step));
    canvas.setScale(scale, { x: viewport.clientWidth / 2, y: viewport.clientHeight / 2 });
    canvas.redraw();
    canvas.emitCanvasChangeEvent();
  }

  protected moveViewport(event: KeyboardEvent): void {
    const canvas = this.canvas();
    if (!canvas || event.target !== event.currentTarget) return;
    const moves: Record<string, Point> = {
      ArrowLeft: { x: 48, y: 0 }, ArrowRight: { x: -48, y: 0 },
      ArrowUp: { x: 0, y: 48 }, ArrowDown: { x: 0, y: -48 }
    };
    const movement = moves[event.key];
    if (!movement) return;
    event.preventDefault();
    const position = canvas.transform.position;
    this.setViewportPosition(canvas, { x: position.x + movement.x, y: position.y + movement.y });
  }

  protected moveNodes(event: FMoveNodesEvent): void {
    if (!this.isTopology || !event.nodes.length) return;
    this.savePositions(event.nodes);
  }

  protected nudgeDevice(x: number, y: number): void {
    const device = this.selectedDevice();
    if (!device || !this.isTopology) return;
    this.savePositions([{ id: device.id, position: { x: device.position.x + x, y: device.position.y + y } }]);
  }

  protected resetLayout(): void {
    if (this.isTopology) {
      this.layout.set({});
      safeRemoveItem(LAYOUT_KEY);
      this.fitPending = true;
      requestAnimationFrame(() => this.initViewport());
    } else {
      this.fit();
    }
  }

  protected changeSize(value: string): void {
    const size = value === '8' ? 8 : 16;
    this.size.set(size);
    this.select('');
    this.choosePatch('1');
  }

  protected select(id: string): void {
    this.selectedId.set(id);
    if (this.isTopology) return;
    const mapping = this.demo.mappings().find((entry) =>
      id === `patch-${entry.position}` || id === `patch-cable-${entry.position}` || id === `outlet-cable-${entry.position}`
      || (entry.switchPort !== null && id === `switch-${entry.switchPort}`)
      || (entry.outlet !== null && id === `outlet-${entry.outlet}`));
    if (mapping) this.choosePatch(String(mapping.position));
  }

  protected choosePatch(value: string): void {
    const mapping = this.demo.mappings().find((entry) => entry.position === Number(value));
    if (!mapping) return;
    this.draft.set(mapping);
    this.feedback.set(null);
  }

  protected updateDraft(field: 'switchPort' | 'outlet', value: string): void {
    this.draft.update((mapping) => ({ ...mapping, [field]: value === '' ? null : Number(value) }));
    this.feedback.set(null);
  }

  protected saveMapping(): void {
    const draft = this.draft();
    const problem = this.demo.save(draft);
    if (problem) {
      this.feedback.set(problem);
      return;
    }
    this.selectedId.set(`patch-${draft.position}`);
    this.feedback.set('saved');
  }

  protected setFilter(value: string): void {
    this.filter.set(value);
    this.keepVisibleSelection();
  }

  protected toggleClients(): void {
    this.collapsed.update((collapsed) => !collapsed);
    this.keepVisibleSelection();
  }

  private keepVisibleSelection(): void {
    if (!this.selected()) this.selectedId.set('');
  }

  private savePositions(nodes: { id: string; position: Point }[]): void {
    this.layout.update((layout) => ({
      ...layout, ...Object.fromEntries(nodes.filter((node) => isPosition(node.position)).map((node) => [node.id, { ...node.position }]))
    }));
    safeSetItem(LAYOUT_KEY, JSON.stringify(this.layout()));
  }

  private setViewportPosition(canvas: FCanvasComponent, position: Point): void {
    canvas.transform.position = position;
    canvas.redraw();
    canvas.emitCanvasChangeEvent();
  }

  private waypoints(link: Link, anchors: Map<string, number>): Point[] {
    const from = anchors.get(link.from);
    const to = anchors.get(link.to);
    if (link.turnY === undefined || from === undefined || to === undefined) return [];
    if (Math.abs(from - to) < 2) return [];
    return [{ x: from, y: link.turnY }, { x: to, y: link.turnY }];
  }
}
