import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { DeviceSelectorComponent } from '../../components/device-selector/device-selector.component';
import { InventoryDevice, NetworkApiService } from '../../services/network-api.service';
import { safeGetItem } from '../../utils/storage';

@Component({
  selector: 'app-device-inventory',
  standalone: true,
  imports: [FormsModule, RouterLink, DeviceSelectorComponent],
  template: `
    <main class="scroll-area h-full px-4 pb-8 pt-4">
      <div class="mx-auto max-w-3xl">
        <a routerLink="/network" class="inline-flex min-h-[44px] items-center text-primary">← {{ de ? 'Netzwerk' : 'Network' }}</a>
        <h1 class="font-heading text-3xl">{{ de ? 'Geräteverwaltung' : 'Device inventory' }}</h1>
        <p role="status" class="mt-3 text-sm text-muted">{{ feedback() }}</p>
        <section class="mt-4 rounded-lg border border-[var(--card-border)] bg-[var(--card-bg)] p-4">
          <app-device-selector [devices]="devices()" [selected]="selected()" [locale]="de ? 'de' : 'en'"
            (selectedChange)="select($event)" />
          @if (current(); as device) {
            <div class="mt-4 grid gap-2">
              <p class="text-sm text-muted">{{ de ? 'FRITZ!-Name' : 'FRITZ! name' }} · {{ device.routerName || '—' }}</p>
              <p class="text-sm text-muted">MAC · {{ device.macAddress || '—' }}</p>
              <label for="local-name">{{ de ? 'Lokaler Anzeigename' : 'Local display name' }}</label>
              <input id="local-name" class="rounded-md border border-[var(--card-border)] bg-bg p-2" [(ngModel)]="localName">
              <button type="button" class="min-h-[44px] rounded-md border border-[var(--card-border)] px-3" (click)="saveName()">
                {{ de ? 'Anzeigename speichern' : 'Save display name' }}
              </button>
            </div>
          }
        </section>
        <form class="mt-4 grid gap-2 rounded-lg border border-[var(--card-border)] bg-[var(--card-bg)] p-4" (ngSubmit)="create()">
          <h2 class="font-heading text-xl">{{ de ? 'Gerät manuell anlegen' : 'Add device manually' }}</h2>
          <label for="manual-name">{{ de ? 'Name' : 'Name' }}</label>
          <input id="manual-name" name="name" class="rounded-md border border-[var(--card-border)] bg-bg p-2" [(ngModel)]="name" required maxlength="255">
          <label for="manual-ip">{{ de ? 'IP-Adresse (optional)' : 'IP address (optional)' }}</label>
          <input id="manual-ip" name="address" class="rounded-md border border-[var(--card-border)] bg-bg p-2" [(ngModel)]="address">
          <label for="manual-mac">{{ de ? 'MAC-Adresse (optional)' : 'MAC address (optional)' }}</label>
          <input id="manual-mac" name="macAddress" class="rounded-md border border-[var(--card-border)] bg-bg p-2" [(ngModel)]="macAddress">
          <button type="submit" class="min-h-[44px] rounded-md border border-[var(--card-border)] px-3">
            {{ de ? 'Gerät speichern' : 'Save device' }}
          </button>
        </form>
      </div>
    </main>
  `
})
export class DeviceInventoryComponent implements OnInit, OnDestroy {
  private readonly api = inject(NetworkApiService);
  protected readonly de = safeGetItem('ip-watch-locale-v1') === 'de';
  protected readonly devices = signal<InventoryDevice[]>([]);
  protected readonly selected = signal<string[]>([]);
  protected readonly feedback = signal('');
  protected name = '';
  protected address = '';
  protected macAddress = '';
  protected localName = '';
  private refreshHandle: ReturnType<typeof setInterval> | undefined;

  ngOnInit(): void {
    void this.reload();
    this.refreshHandle = setInterval(() => void this.reload(), 15000);
  }
  ngOnDestroy(): void { clearInterval(this.refreshHandle); }
  protected current(): InventoryDevice | undefined { return this.devices().find((device) => device.id === this.selected()[0]); }
  protected select(ids: string[]): void {
    const added = ids.find((id) => !this.selected().includes(id));
    this.selected.set(added ? [added] : []);
    this.localName = this.current()?.localName ?? '';
  }
  protected async reload(): Promise<void> {
    try { this.devices.set(await firstValueFrom(this.api.getInventoryDevices())); }
    catch { this.feedback.set(this.de ? 'Geräteinventar nicht verfügbar.' : 'Device inventory unavailable.'); }
  }
  protected async create(): Promise<void> {
    try {
      await firstValueFrom(this.api.createInventoryDevice(this.name, this.address, this.macAddress));
      this.name = '';
      this.address = '';
      this.macAddress = '';
      this.feedback.set('');
      await this.reload();
    } catch { this.feedback.set(this.de ? 'Gerät konnte nicht gespeichert werden.' : 'Device could not be saved.'); }
  }
  protected async saveName(): Promise<void> {
    const device = this.current();
    if (!device) return;
    try {
      await firstValueFrom(this.api.setInventoryDeviceName(device.id, this.localName || null));
      this.feedback.set('');
      await this.reload();
    } catch { this.feedback.set(this.de ? 'Name konnte nicht gespeichert werden.' : 'Name could not be saved.'); }
  }
}
