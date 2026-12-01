import { TestBed } from '@angular/core/testing';

import { DeviceStoreService } from './device-store.service';
import { ProbeApiService } from './probe-api.service';
import { NetworkApiService } from './network-api.service';
import { of } from 'rxjs';

describe('DeviceStoreService', () => {
  let service: DeviceStoreService;
  let probeApiSpy: jasmine.SpyObj<ProbeApiService>;
  let networkApiSpy: jasmine.SpyObj<NetworkApiService>;

  beforeEach(async () => {
    localStorage.clear();

    probeApiSpy = jasmine.createSpyObj<ProbeApiService>('ProbeApiService', [
      'checkStatuses'
    ]);
    probeApiSpy.checkStatuses.and.resolveTo([]);
    networkApiSpy = jasmine.createSpyObj<NetworkApiService>('NetworkApiService', ['getInventoryDevices', 'getDevices']);

    TestBed.configureTestingModule({
      providers: [DeviceStoreService, { provide: ProbeApiService, useValue: probeApiSpy }, { provide: NetworkApiService, useValue: networkApiSpy }]
    });

    service = TestBed.inject(DeviceStoreService);
    await service.initialize();
  });

  it('seeds the configured default devices on first initialize', () => {
    const devices = service.devices();
    expect(devices.map(({ name }) => name)).toEqual(jasmine.arrayContaining(['PS5-Leo', 'PS5-Ben', 'PS5-Frank', 'PC-Ben']));
  });

  it('adds a new valid device and persists it in local state', async () => {
    await service.addDevice({
      name: 'Bedroom TV',
      type: 'TV',
      ip: '192.168.16.40',
      probeProtocol: null,
      probePort: null
    });

    const devices = service.devices();
    expect(devices.some((item) => item.ip === '192.168.16.40')).toBeTrue();
  });

  it('normalizes IPv4 before persisting (removes leading zeros)', async () => {
    await service.addDevice({
      name: 'Router',
      type: 'PC',
      ip: '192.168.016.030',
      probeProtocol: null,
      probePort: null
    });

    const devices = service.devices();
    expect(devices.some((item) => item.ip === '192.168.16.30')).toBeTrue();
  });

  it('rejects duplicate IP addresses', async () => {
    await expectAsync(
      service.addDevice({ name: 'Alpha', type: 'PC', ip: '192.168.16.50', probeProtocol: null, probePort: null })
    ).toBeResolved();
    await expectAsync(
      service.addDevice({ name: 'Beta', type: 'PC', ip: '192.168.16.50', probeProtocol: null, probePort: null })
    ).toBeRejectedWithError(
      'A device with this IP already exists.'
    );
  });

  it('rejects invalid IPv4 input', async () => {
    await expectAsync(
      service.addDevice({ name: 'Invalid', type: 'PC', ip: '999.168.1.1', probeProtocol: null, probePort: null })
    ).toBeRejectedWithError(
      'IP must be a valid IPv4 address.'
    );
  });

  it('updates the router name but retains the tracked address until the observation is current and complete', async () => {
    const observedAt = '2026-01-01T10:00:00Z';
    const entry = {
      id: 'shared-device', macAddress: '02:00:00:00:00:01', routerName: 'Renamed', localName: null,
      addresses: ['192.0.2.2'], reportedActive: true, observedAt, manual: false
    };
    const snapshot = {
      source: 'fritz-tr064' as const, state: 'stale' as const, observedAt, router: null, hosts: [], partial: false
    };
    networkApiSpy.getInventoryDevices.and.returnValue(of([entry]));
    networkApiSpy.getDevices.and.returnValue(of(snapshot));
    await service.addDevice({
      name: 'Old name', type: 'PC', ip: '192.0.2.1', probeProtocol: null, probePort: null, inventoryDeviceId: entry.id
    });
    await service.syncStatusesFromProbe();
    expect(service.devices().find((device) => device.inventoryDeviceId === entry.id)?.name).toBe('Renamed');
    expect(service.devices().find((device) => device.inventoryDeviceId === entry.id)?.ip).toBe('192.0.2.1');
    networkApiSpy.getDevices.and.returnValue(of({ ...snapshot, state: 'ready' }));
    await service.syncStatusesFromProbe();
    expect(service.devices().find((device) => device.inventoryDeviceId === entry.id)?.ip).toBe('192.0.2.2');
  });
});
