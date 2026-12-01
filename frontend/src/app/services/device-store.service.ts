import { Injectable, computed, signal } from '@angular/core';

import { CreateDeviceInput, Device } from '../models/device';
import { ProbeStatus } from '../models/probe';
import { ProbeApiService } from './probe-api.service';
import { NetworkApiService } from './network-api.service';
import { firstValueFrom } from 'rxjs';
import { safeGetItem, safeSetItem } from '../utils/storage';
import { generateId } from '../utils/uuid';

const DB_NAME = 'ip-watch-db';
const DB_VERSION = 1;
const DEVICES_STORE = 'devices';
const SEEDED_FLAG = 'ip-watch-seeded-v1';

/**
 * Manages device list state and local persistence for the initial frontend setup.
 */
@Injectable({ providedIn: 'root' })
export class DeviceStoreService {
  constructor(private readonly probeApi: ProbeApiService, private readonly networkApi: NetworkApiService) {}

  private readonly devicesState = signal<Device[]>([]);
  private readonly loadingState = signal(true);
  private readonly probeConnectionState = signal<'idle' | 'connected' | 'unavailable'>('idle');
  private readonly storageModeState = signal<'indexeddb' | 'memory'>('indexeddb');
  private db: IDBDatabase | null = null;
  private useMemoryStore = false;
  private memoryDevices: Device[] = [];
  private syncing = false;

  readonly devices = computed(() => this.devicesState());
  readonly loading = computed(() => this.loadingState());
  readonly probeConnection = computed(() => this.probeConnectionState());
  readonly storageMode = computed(() => this.storageModeState());

  /**
   * Initializes IndexedDB connection and loads seeded/local device data.
   */
  async initialize(): Promise<void> {
    try {
      this.db = await this.openDatabase();
    } catch {
      this.useMemoryStore = true;
      this.storageModeState.set('memory');
    }

    try {
      await this.ensureSeedData();
      this.devicesState.set(await this.readAllDevices());
    } catch {
      this.devicesState.set([]);
    } finally {
      this.loadingState.set(false);
      this.setProbeConnectionPending();
      this.syncStatusesFromProbe().catch(() => {
        this.probeConnectionState.set('unavailable');
      });
    }
  }

  /**
   * Adds a new user-defined device and persists it to IndexedDB.
   */
  async addDevice(input: CreateDeviceInput): Promise<void> {
    const normalized = this.validateInput(input);

    const item: Device = {
      id: generateId(),
      name: normalized.name,
      type: normalized.type,
      ip: normalized.ip,
      probeProtocol: normalized.probeProtocol,
      probePort: normalized.probePort,
      fritzMac: normalized.fritzMac ?? null,
      inventoryDeviceId: normalized.inventoryDeviceId ?? null,
      statusSource: 'UNKNOWN',
      isReachable: false,
      lastCheckedAt: new Date().toISOString(),
      pingReachable: null,
      httpReachable: null
    };

    await this.putDevice(item);
    this.devicesState.update((current) => [item, ...current]);
  }

  /**
   * Updates an existing device and persists it to IndexedDB.
   */
  async updateDevice(deviceId: string, input: CreateDeviceInput): Promise<void> {
    const normalized = this.validateInput(input, deviceId);
    const existing = this.devicesState().find((item) => item.id === deviceId);
    if (!existing) {
      throw new Error('Device not found.');
    }

    const updatedDevice: Device = {
      ...existing,
      name: normalized.name,
      type: normalized.type,
      ip: normalized.ip,
      probeProtocol: normalized.probeProtocol,
      probePort: normalized.probePort,
      fritzMac: normalized.fritzMac ?? null,
      inventoryDeviceId: normalized.inventoryDeviceId ?? null
    };

    await this.putDevice(updatedDevice);
    this.devicesState.update((current) => current.map((item) => (item.id === deviceId ? updatedDevice : item)));
  }

  /**
   * Removes a device from local IndexedDB.
   */
  async deleteDevice(deviceId: string): Promise<void> {
    await this.deleteDeviceFromDb(deviceId);
    this.devicesState.update((current) => current.filter((item) => item.id !== deviceId));
  }

  /**
   * Returns a lightweight status summary for dashboard cards.
   */
  getSummary(): { total: number; online: number; offline: number } {
    const items = this.devicesState();
    const online = items.filter((d) => d.isReachable).length;
    return { total: items.length, online, offline: items.length - online };
  }

  /**
   * Pulls latest statuses from the probe API and merges by IP.
   */
  async syncStatusesFromProbe(): Promise<void> {
    if (this.syncing) return;
    this.syncing = true;
    this.setProbeConnectionPending();
    try {
      const tracked = this.devicesState();
      if (tracked.some((device) => device.inventoryDeviceId)) {
        try {
          const inventory = await firstValueFrom(this.networkApi.getInventoryDevices());
          const snapshot = await firstValueFrom(this.networkApi.getDevices()).catch(() => null);
          const current = this.devicesState();
          const updated = current.map((device) => {
            const entry = inventory.find((item) => item.id === device.inventoryDeviceId);
            if (!entry) return device;
            const addresses = entry.addresses.filter((address) => !address.includes(':'));
            const name = entry.localName || entry.routerName;
            const currentObservation = snapshot?.state === 'ready' && !snapshot.partial
              && snapshot.observedAt !== null && snapshot.observedAt === entry.observedAt;
            const usableAddress = (entry.manual && !entry.observedAt || currentObservation)
              && addresses.length === 1
              && !current.some((other) => other.id !== device.id && other.ip === addresses[0])
              && !inventory.some((other) => other.id !== entry.id && other.addresses.includes(addresses[0]));
            return { ...device, ip: usableAddress ? addresses[0] : device.ip, name: name || device.name };
          });
          await Promise.all(updated.map((device) => this.putDevice(device)));
          this.devicesState.set(updated);
        } catch {
          // Keep the last known tracked device settings.
        }
      }
      if (tracked.some((device) => device.fritzMac && !device.inventoryDeviceId)) {
        try {
          const snapshot = await firstValueFrom(this.networkApi.getDevices());
          if (snapshot.state === 'ready' && snapshot.hosts) {
            const current = this.devicesState();
            const updated = current.map((device) => {
              if (!device.fritzMac || device.inventoryDeviceId) return device;
              const matches = snapshot.hosts!.filter((host) => host.macAddress === device.fritzMac);
              const addresses = matches.length === 1 ? matches[0].addresses.filter((address) => !address.includes(':')) : [];
              if (addresses.length !== 1 || addresses[0] === device.ip ||
                  snapshot.hosts!.filter((host) => host.addresses.includes(addresses[0])).length !== 1 ||
                  current.some((other) => other.id !== device.id && other.ip === addresses[0])) return device;
              return { ...device, ip: addresses[0] };
            });
            await Promise.all(updated.filter((device, index) => device !== current[index]).map((device) => this.putDevice(device)));
            this.devicesState.set(updated);
          }
        } catch {
          // Keep the last verified address when discovery is unavailable.
        }
      }
      const statusRequest = this.devicesState().map((device) => ({
        name: device.name.length < 2 ? `${device.name}.` : device.name.slice(0, 40),
        type: device.type,
        ip: device.ip,
        probeProtocol: device.probeProtocol,
        probePort: device.probePort
      }));
      const statuses = await this.probeApi.checkStatuses(statusRequest);

      const map = new Map<string, ProbeStatus>();
      statuses.forEach((status) => map.set(status.ip, status));
      const checkedAt = new Date().toISOString();

      const updated = this.devicesState().map((device) => {
        const probeStatus = map.get(device.ip);
        if (!probeStatus) {
          return {
            ...device,
            isReachable: false,
            statusSource: 'UNKNOWN' as const,
            lastCheckedAt: checkedAt,
            pingReachable: null,
            latencyMs: null,
            httpReachable: null
          };
        }
        return {
          ...device,
          isReachable: probeStatus.isReachable,
          statusSource: probeStatus.statusSource,
          lastCheckedAt: probeStatus.lastCheckedAt,
          pingReachable: probeStatus.pingReachable,
          latencyMs: probeStatus.latencyMs ?? null,
          latencyHistory: [...(device.latencyHistory ?? []), {
            at: probeStatus.lastCheckedAt,
            latencyMs: probeStatus.latencyMs ?? null,
            responded: probeStatus.pingReachable
          }].slice(-120),
          httpReachable: probeStatus.httpReachable
        };
      });

      this.devicesState.set(updated);
      await Promise.all(updated.map((item) => this.putDevice(item)));
      this.probeConnectionState.set(statuses.length > 0 ? 'connected' : 'unavailable');
    } catch {
      const checkedAt = new Date().toISOString();
      const unknown = this.devicesState().map((device) => ({
        ...device,
        isReachable: false,
        statusSource: 'UNKNOWN' as const,
        lastCheckedAt: checkedAt,
        pingReachable: null,
        latencyMs: null,
        httpReachable: null
      }));
      this.devicesState.set(unknown);
      await Promise.all(unknown.map((item) => this.putDevice(item)));
      this.probeConnectionState.set('unavailable');
    } finally {
      this.syncing = false;
    }
  }

  setProbeConnectionPending(): void {
    this.probeConnectionState.set('idle');
  }

  private openDatabase(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      let settled = false;
      const timeoutHandle = window.setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        reject(new Error('IndexedDB open timed out.'));
      }, 1500);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(DEVICES_STORE)) {
          db.createObjectStore(DEVICES_STORE, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutHandle);
        resolve(request.result);
      };
      request.onerror = () => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutHandle);
        reject(request.error ?? new Error('IndexedDB open failed.'));
      };
      request.onblocked = () => {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutHandle);
        reject(new Error('IndexedDB open blocked.'));
      };
    });
  }

  private async ensureSeedData(): Promise<void> {
    if (safeGetItem(SEEDED_FLAG) === '1') {
      return;
    }

    const seed: Device[] = [
      {
        id: generateId(),
        name: 'PS5-Leo',
        type: 'PS5',
        ip: '192.168.16.130',
        probeProtocol: null,
        probePort: null,
        statusSource: 'UNKNOWN',
        isReachable: false,
        lastCheckedAt: new Date().toISOString(),
        pingReachable: null,
        httpReachable: null
      },
      {
        id: generateId(),
        name: 'PS5-Ben',
        type: 'PS5',
        ip: '192.168.16.39',
        probeProtocol: null,
        probePort: null,
        statusSource: 'UNKNOWN',
        isReachable: false,
        lastCheckedAt: new Date().toISOString(),
        pingReachable: null,
        httpReachable: null
      },
      {
        id: generateId(),
        name: 'PS5-Frank',
        type: 'PS5',
        ip: '192.168.16.85',
        probeProtocol: null,
        probePort: null,
        statusSource: 'UNKNOWN',
        isReachable: false,
        lastCheckedAt: new Date().toISOString(),
        pingReachable: null,
        httpReachable: null
      },
      {
        id: generateId(),
        name: 'PC-Ben',
        type: 'PC',
        ip: '192.168.16.138',
        probeProtocol: null,
        probePort: null,
        statusSource: 'UNKNOWN',
        isReachable: false,
        lastCheckedAt: new Date().toISOString(),
        pingReachable: null,
        httpReachable: null
      }
    ];

    await Promise.all(seed.map((entry) => this.putDevice(entry)));
    safeSetItem(SEEDED_FLAG, '1');
  }

  private readAllDevices(): Promise<Device[]> {
    if (this.useMemoryStore) {
      const items = [...this.memoryDevices].sort((a, b) => b.lastCheckedAt.localeCompare(a.lastCheckedAt));
      return Promise.resolve(items);
    }

    const db = this.getDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DEVICES_STORE, 'readonly');
      const store = tx.objectStore(DEVICES_STORE);
      const request = store.getAll();

      request.onsuccess = () => {
        const items = (request.result as Device[]).sort((a, b) => b.lastCheckedAt.localeCompare(a.lastCheckedAt));
        resolve(items);
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB read failed.'));
    });
  }

  private putDevice(device: Device): Promise<void> {
    if (this.useMemoryStore) {
      const index = this.memoryDevices.findIndex((entry) => entry.id === device.id);
      if (index >= 0) {
        this.memoryDevices[index] = device;
      } else {
        this.memoryDevices.push(device);
      }
      return Promise.resolve();
    }

    const db = this.getDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DEVICES_STORE, 'readwrite');
      tx.objectStore(DEVICES_STORE).put(device);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed.'));
    });
  }

  private deleteDeviceFromDb(deviceId: string): Promise<void> {
    if (this.useMemoryStore) {
      this.memoryDevices = this.memoryDevices.filter((entry) => entry.id !== deviceId);
      return Promise.resolve();
    }

    const db = this.getDatabase();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DEVICES_STORE, 'readwrite');
      tx.objectStore(DEVICES_STORE).delete(deviceId);

      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed.'));
    });
  }

  private getDatabase(): IDBDatabase {
    if (this.useMemoryStore) {
      throw new Error('IndexedDB is unavailable.');
    }
    if (!this.db) {
      throw new Error('Device store has not been initialized.');
    }
    return this.db;
  }

  private isIpv4(value: string): boolean {
    const parts = value.split('.');
    if (parts.length !== 4) {
      return false;
    }

    return parts.every((part) => {
      if (!/^\d{1,3}$/.test(part)) {
        return false;
      }
      const num = Number(part);
      return num >= 0 && num <= 255;
    });
  }

  private validateInput(input: CreateDeviceInput, excludeDeviceId?: string): CreateDeviceInput {
    const normalizedName = input.name.trim();
    const normalizedIp = this.normalizeIpv4(this.sanitizeIpv4Input(input.ip));
    const normalizedProbeProtocol = input.probeProtocol;
    const normalizedProbePort = input.probePort;

    if (input.inventoryDeviceId
      ? normalizedName.length < 1 || normalizedName.length > 255
      : normalizedName.length < 2 || normalizedName.length > 40) {
      throw new Error('Name must be between 2 and 40 characters.');
    }

    if (!this.isIpv4(normalizedIp)) {
      throw new Error('IP must be a valid IPv4 address.');
    }
    if (normalizedProbeProtocol !== null && normalizedProbeProtocol !== 'http' && normalizedProbeProtocol !== 'https') {
      throw new Error('Probe protocol must be http or https.');
    }
    if (
      normalizedProbePort !== null &&
      (!Number.isInteger(normalizedProbePort) || normalizedProbePort < 1 || normalizedProbePort > 65535)
    ) {
      throw new Error('Probe port must be between 1 and 65535.');
    }

    const duplicate = this.devicesState().find(
      (item) => item.ip === normalizedIp && (!excludeDeviceId || item.id !== excludeDeviceId)
    );
    if (duplicate) {
      throw new Error('A device with this IP already exists.');
    }

    return {
      name: normalizedName,
      type: input.type,
      ip: normalizedIp,
      probeProtocol: normalizedProbeProtocol,
      probePort: normalizedProbePort,
      fritzMac: input.fritzMac ?? null,
      inventoryDeviceId: input.inventoryDeviceId ?? null
    };
  }

  private normalizeIpv4(value: string): string {
    if (!this.isIpv4(value)) {
      return value;
    }
    return value
      .split('.')
      .map((part) => String(Number(part)))
      .join('.');
  }

  private sanitizeIpv4Input(value: string): string {
    return value
      .normalize('NFKC')
      .replace(/[。．｡,]/g, '.')
      .replace(/\s+/g, '.')
      .replace(/[^\d.]/g, '')
      .replace(/\.{2,}/g, '.')
      .replace(/^\./, '')
      .replace(/\.$/, '')
      .trim();
  }
}
