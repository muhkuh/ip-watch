export type View = 'topology' | 'wiring';
export type SwitchSize = 8 | 16;
export type Locale = 'de' | 'en';
export type LinkStatus = 'active' | 'inactive' | 'stale' | 'unknown' | 'unpatched' | 'spare';
export type Source = 'observed' | 'manual' | 'inferred' | 'unknown';
export type Point = { x: number; y: number };

export interface Mapping {
  position: number;
  switchPort: number | null;
  outlet: number | null;
}

export interface Item {
  id: string;
  label: string;
  detail: string;
  status: LinkStatus;
  source: Source;
  type?: 'LAN' | 'WLAN';
  ip?: string;
  mac?: string;
}

export interface Port extends Item {
  number: number;
  anchor: 'top' | 'bottom' | 'both';
}

export interface Device extends Item {
  position: Point;
  kind: 'router' | 'hardware' | 'outlet' | 'mesh' | 'client' | 'unknown';
  ports?: Port[];
  room?: number;
}

export interface Link extends Item {
  from: string;
  fromAnchor: string;
  to: string;
  toAnchor: string;
  turnY?: number;
}

export const FIXTURE_TIME = '2026-12-01T10:00:00Z';
export const ROOMS = [
  { index: 1, x: 32, outlets: [1, 4] },
  { index: 2, x: 365, outlets: [2] },
  { index: 3, x: 698, outlets: [3] }
];
export const OUTLETS = ROOMS.flatMap((room) => room.outlets).sort((a, b) => a - b);

export const statusLabels = {
  de: { active: 'Aktiv', inactive: 'Inaktiv', stale: 'Veraltet', unknown: 'Unbekannt', unpatched: 'Ungepatcht', spare: 'Reserve' },
  en: { active: 'Active', inactive: 'Inactive', stale: 'Stale', unknown: 'Unknown', unpatched: 'Unpatched', spare: 'Spare' }
};

export const sourceLabels = {
  de: { observed: 'Beispielbeobachtung', manual: 'Manuelle Demo-Zuordnung', inferred: 'Abgeleitet (Demo)', unknown: 'Unbekannt' },
  en: { observed: 'Example observation', manual: 'Manual demo mapping', inferred: 'Inferred (demo)', unknown: 'Unknown' }
};

export function roomLabel(locale: Locale, index: number): string {
  return locale === 'de' ? `Demo-Raum ${index}` : `Demo room ${index}`;
}

export function outletLabel(locale: Locale, index: number): string {
  return locale === 'de' ? `Dose ${index}` : `Outlet ${index}`;
}

export function outletName(locale: Locale, index: number): string {
  const room = ROOMS.find((entry) => entry.outlets.includes(index));
  return room ? `${roomLabel(locale, room.index)} / ${outletLabel(locale, index)}` : outletLabel(locale, index);
}

export function createMappings(size: SwitchSize): Mapping[] {
  const switchPorts = size === 16 ? [2, 6, 9] : [1, 3, 5];
  return Array.from({ length: 12 }, (_, index) => ({
    position: index + 1,
    switchPort: switchPorts[index] ?? null,
    outlet: index < 3 ? index + 1 : null
  }));
}

export function validateMapping(
  mapping: Mapping, mappings: readonly Mapping[], size: SwitchSize
): 'invalid' | 'duplicateSwitch' | 'duplicateOutlet' | null {
  if (!mappings.some((entry) => entry.position === mapping.position)) return 'invalid';
  if (mapping.switchPort !== null && (!Number.isInteger(mapping.switchPort) || mapping.switchPort < 1 || mapping.switchPort >= size)) {
    return 'invalid';
  }
  if (mapping.outlet !== null && !OUTLETS.includes(mapping.outlet)) return 'invalid';
  const others = mappings.filter((entry) => entry.position !== mapping.position);
  if (mapping.switchPort !== null && others.some((entry) => entry.switchPort === mapping.switchPort)) return 'duplicateSwitch';
  if (mapping.outlet !== null && others.some((entry) => entry.outlet === mapping.outlet)) return 'duplicateOutlet';
  return null;
}

export function buildVisualization(
  locale: Locale, view: View, size: SwitchSize, mappings: readonly Mapping[]
): { devices: Device[]; links: Link[] } {
  const de = locale === 'de';
  const topology = view === 'topology';
  const uplinkLabel = de ? 'Router-Uplink' : 'Router uplink';
  const patchPanel = de ? 'Passives Patchpanel' : 'Passive patch panel';
  const switchLabel = size === 16
    ? de ? 'Geplanter 16-Port-Switch' : 'Planned 16-port switch'
    : de ? '8-Port-Switch' : '8-port switch';
  const linkStatus = (port: number): LinkStatus => {
    const examplePorts = size === 16 ? [2, 6, 9, 12] : [1, 3, 5, 6];
    if (port === size || port === examplePorts[0]) return 'active';
    if (port === examplePorts[1]) return 'stale';
    if (port === examplePorts[2]) return 'unknown';
    if (port === examplePorts[3]) return 'inactive';
    return 'spare';
  };
  const switchPorts: Port[] = Array.from({ length: size }, (_, index) => ({
    id: `switch-${index + 1}`, number: index + 1, label: `Switch · ${de ? 'Port' : 'port'} ${index + 1}`,
    detail: index + 1 === size ? uplinkLabel : switchLabel,
    status: linkStatus(index + 1), source: 'observed', anchor: index + 1 === size ? 'top' : 'bottom'
  }));
  const patchPorts: Port[] = mappings.map((mapping) => ({
    id: `patch-${mapping.position}`, number: mapping.position,
    label: `${de ? 'Patchpanel' : 'Patch panel'} · ${de ? 'Port' : 'port'} ${mapping.position}`,
    detail: mapping.switchPort === null
      ? patchPanel
      : de ? `Linkstatus von Switch-Port ${mapping.switchPort} abgeleitet` : `Link status derived from switch port ${mapping.switchPort}`,
    status: mapping.switchPort === null ? 'unpatched' : linkStatus(mapping.switchPort), source: 'manual', anchor: 'both'
  }));
  switchPorts.forEach((port) => {
    if (port.status === 'spare' && mappings.some((mapping) => mapping.switchPort === port.number)) port.status = 'unknown';
  });
  patchPorts.forEach((port) => {
    if (port.status === 'spare') port.status = 'unknown';
  });

  const devices: Device[] = [
    { id: 'router', label: 'FRITZ!Box 5690 Pro', detail: 'Mesh Master', kind: 'router', position: { x: 370, y: 29 }, status: 'active', source: 'observed' },
    { id: 'switch', label: switchLabel, detail: size === 16 ? (de ? 'Geplante Hardware' : 'Planned hardware') : (de ? 'Hardwareprofil' : 'Hardware profile'), kind: 'hardware', position: { x: 32, y: 131 }, ports: switchPorts, status: 'unknown', source: 'manual' },
    { id: 'patch', label: patchPanel, detail: de ? '12 Positionen · passiv' : '12 positions · passive', kind: 'hardware', position: { x: 32, y: 316 }, ports: patchPorts, status: 'unknown', source: 'manual' }
  ];

  for (const room of ROOMS) {
    for (const [index, outlet] of room.outlets.entries()) {
      devices.push({
        id: `outlet-${outlet}`, label: outletLabel(locale, outlet), detail: roomLabel(locale, room.index),
        room: room.index, kind: 'outlet', position: { x: room.x + 19 + 134 * index, y: 519 },
        status: mappings.some((mapping) => mapping.outlet === outlet) ? 'unknown' : 'unpatched', source: 'manual'
      });
    }
  }

  if (topology) {
    devices.push(
      { id: 'mesh-5490', label: 'FRITZ!Box 5490', detail: 'LAN Mesh', room: 1, kind: 'mesh', position: { x: 51, y: 571 }, status: 'active', source: 'observed' },
      { id: 'mesh-repeater', label: 'FRITZ!Repeater', detail: 'LAN Mesh', room: 2, kind: 'mesh', position: { x: 384, y: 571 }, status: 'stale', source: 'observed' },
      { id: 'client-laptop', label: 'Demo-Laptop', detail: 'WLAN', room: 1, kind: 'client', position: { x: 51, y: 652 }, status: 'active', source: 'observed', ip: '192.0.2.10', mac: '02:00:00:00:00:10', type: 'WLAN' },
      { id: 'client-phone', label: de ? 'Demo-Smartphone' : 'Demo phone', detail: 'WLAN', room: 2, kind: 'client', position: { x: 384, y: 652 }, status: 'stale', source: 'observed', type: 'WLAN' },
      { id: 'client-wired', label: de ? 'Demo-LAN-Gerät' : 'Demo LAN device', detail: 'LAN', room: 3, kind: 'client', position: { x: 717, y: 598 }, status: 'unknown', source: 'inferred', type: 'LAN' },
      { id: 'pi', label: 'Raspberry Pi', detail: de ? 'Position unbekannt' : 'Placement unknown', kind: 'unknown', position: { x: 737, y: 39 }, status: 'unknown', source: 'unknown' }
    );
  }

  const links: Link[] = [{
    id: 'uplink', label: uplinkLabel, detail: `FRITZ!Box → ${switchPorts[size - 1].label}`, from: 'router', fromAnchor: 'router-out',
    to: `switch-${size}`, toAnchor: `switch-${size}-in`, type: 'LAN', status: 'active', source: 'manual', turnY: 105
  }];
  const patchLinks = mappings.filter((mapping) => mapping.switchPort !== null).sort((a, b) => {
    return (a.switchPort ?? 0) - (b.switchPort ?? 0);
  });
  for (const [index, mapping] of patchLinks.entries()) {
    const port = mapping.switchPort;
    const position = mapping.position;
    links.push({
      id: `patch-cable-${position}`, label: `Switch ${port} → Patch ${position}`,
      detail: de ? 'Patchkabel' : 'Patch cable', from: `switch-${port}`, fromAnchor: `switch-${port}-out`,
      to: `patch-${position}`, toAnchor: `patch-${position}-in`, type: 'LAN', status: patchPorts[position - 1].status,
      source: 'manual', turnY: 239 + index * 6
    });
  }
  const outletMappings = mappings.flatMap(({ position, outlet }) => outlet === null ? [] : [{ position, outlet }]);
  for (const [index, { position, outlet }] of outletMappings.entries()) {
    links.push({
      id: `outlet-cable-${position}`, label: `Patch ${position} → ${outletName(locale, outlet)}`,
      detail: de ? 'Festverkabelung' : 'Permanent cable', from: `patch-${position}`, fromAnchor: `patch-${position}-out`,
      to: `outlet-${outlet}`, toAnchor: `outlet-${outlet}-in`,
      type: 'LAN', status: 'unknown', source: 'manual', turnY: 466 - index * 10
    });
  }

  if (topology) {
    const clientLink = (from: string, to: string, type: 'LAN' | 'WLAN', status: LinkStatus, source: Source, turnY?: number): Link => ({
      id: `${from}-${to}`, label: `${devices.find((device) => device.id === from)?.label} → ${devices.find((device) => device.id === to)?.label}`,
      detail: type, from, fromAnchor: `${from}-out`, to, toAnchor: `${to}-in`, type, status, source, turnY
    });
    links.push(
      clientLink('outlet-1', 'mesh-5490', 'LAN', 'unknown', 'manual'),
      clientLink('outlet-2', 'mesh-repeater', 'LAN', 'unknown', 'manual'),
      clientLink('mesh-5490', 'client-laptop', 'WLAN', 'active', 'observed'),
      clientLink('mesh-repeater', 'client-phone', 'WLAN', 'stale', 'observed'),
      clientLink('outlet-3', 'client-wired', 'LAN', 'unknown', 'inferred', 584)
    );
  }
  return { devices, links };
}
