import { buildVisualization, createMappings, validateMapping } from './visualization-model';

describe('network visualization fixtures', () => {
  for (const size of [8, 16] as const) {
    it(`renders ${size} unique switch ports and 12 patch positions with a dedicated uplink`, () => {
      const { devices, links } = buildVisualization('en', 'wiring', size, createMappings(size));
      const switchPorts = devices.find((device) => device.id === 'switch')?.ports ?? [];
      const patchPorts = devices.find((device) => device.id === 'patch')?.ports ?? [];
      const uplink = links.find((link) => link.id === 'uplink');
      expect(switchPorts.map((port) => port.number)).toEqual(Array.from({ length: size }, (_, index) => index + 1));
      expect(patchPorts.map((port) => port.number)).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
      expect(uplink?.to).toBe(`switch-${size}`);
      expect(links.filter((link) => link.from === uplink?.to)).toEqual([]);
    });
  }

  it('rejects duplicate endpoints and the reserved uplink, and allows an unpatched position', () => {
    const mappings = createMappings(16);
    const [first, second] = mappings;
    expect(validateMapping({ ...first, switchPort: second.switchPort }, mappings, 16)).toBe('duplicateSwitch');
    expect(validateMapping({ ...first, outlet: second.outlet }, mappings, 16)).toBe('duplicateOutlet');
    expect(validateMapping({ ...first, switchPort: 16 }, mappings, 16)).toBe('invalid');
    expect(validateMapping({ ...first, switchPort: null, outlet: null }, mappings, 16)).toBeNull();
  });

  it('keeps the Pi unmapped and reserves wireless edges for the topology view', () => {
    const mappings = createMappings(16);
    const topology = buildVisualization('en', 'topology', 16, mappings);
    const wiring = buildVisualization('en', 'wiring', 16, mappings);
    expect(topology.devices.find((device) => device.id === 'pi')?.source).toBe('unknown');
    expect(topology.links.some((link) => link.from === 'pi' || link.to === 'pi')).toBeFalse();
    expect(topology.links.filter((link) => link.type === 'WLAN').length).toBe(2);
    expect(wiring.links.some((link) => link.type === 'WLAN')).toBeFalse();
  });
});
