import { Component, computed, input, output, signal } from '@angular/core';
import { InventoryDevice } from '../../services/network-api.service';

@Component({
  selector: 'app-device-selector',
  standalone: true,
  template: `
    <label class="block text-sm" [attr.for]="selectorId()">{{ locale() === 'de' ? 'Geräte suchen' : 'Search devices' }}</label>
    <input class="mt-1 w-full rounded-md border border-[var(--card-border)] bg-bg px-3 py-2 text-text"
      type="search" [id]="selectorId()" [value]="query()" (input)="query.set($any($event.target).value)">
    <ul class="mt-2 max-h-56 space-y-1 overflow-y-auto">
      @for (device of filtered(); track device.id) {
        <li>
          <label class="flex min-h-[44px] items-center gap-2 text-sm">
            <input type="checkbox" [checked]="selected().includes(device.id)"
              (change)="toggle(device.id, $any($event.target).checked)">
            <span>{{ device.localName || device.routerName || device.macAddress || unknown() }}
              · {{ device.addresses.join(', ') || unknown() }} · {{ status(device) }}
              @if (device.observedAt) { · {{ device.observedAt }} }</span>
          </label>
        </li>
      }
    </ul>
  `
})
export class DeviceSelectorComponent {
  readonly devices = input.required<InventoryDevice[]>();
  readonly selected = input<string[]>([]);
  readonly locale = input<'de' | 'en'>('en');
  readonly selectorId = input('device-search');
  readonly selectedChange = output<string[]>();
  protected readonly query = signal('');
  protected readonly filtered = computed(() => {
    const query = this.query().trim().toLowerCase();
    return this.devices().filter((device) =>
      [device.localName, device.routerName, device.macAddress, ...device.addresses]
        .some((value) => value?.toLowerCase().includes(query)));
  });

  protected unknown(): string { return this.locale() === 'de' ? 'Unbekannt' : 'Unknown'; }
  protected status(device: InventoryDevice): string {
    if (device.reportedActive === null) return this.unknown();
    return device.reportedActive ? (this.locale() === 'de' ? 'Aktiv' : 'Active') : (this.locale() === 'de' ? 'Inaktiv' : 'Inactive');
  }
  protected toggle(id: string, checked: boolean): void {
    this.selectedChange.emit(checked ? [...this.selected(), id] : this.selected().filter((item) => item !== id));
  }
}
