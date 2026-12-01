# IP Watch — Network visualization specification

Status: proposed for owner approval, 2026-12-01. Read AGENTS.md and the roadmap first. This addendum governs visual scope; preserve all legacy functions. References are binding for visual hierarchy and appearance, not actual wiring or live status.

## Required views

### A. Interactive network topology

Reference: [network-topology-reference.svg](assets/network-topology-reference.svg).
- Top-down hierarchy: FRITZ!Box 5690 Pro (mesh master), central switch, passive 12-port patch panel, room outlets, LAN mesh nodes and clients. Raspberry Pi placement must remain unknown until mapped. Do not invent room names or repeater model.
- Custom device cards, numbered ports, compact rounded corners, orthogonal links, generous spacing, room groups with dashed borders. Wired links solid; wireless links dashed and explicitly labeled. Keep the visual hierarchy at default zoom; avoid force-directed hairballs.
- Pan, zoom, fit-to-view, drag nodes and persist layout; reset to default. Click nodes/ports/edges for details, keyboard-accessible alternatives, touch support. Highlight connected paths; collapse client groups and filter devices without losing context. Dragging changes layout only, never wiring.
- Device details: name, role, IP/MAC when known, link type, source, timestamp, status. Do not display invented values. Distinguish observed, manual and inferred links.

### B. Physical wiring

Reference: [physical-wiring-reference.svg](assets/physical-wiring-reference.svg).
- Front-panel-style switch with 16 individually addressable ports for the planned switch, 12 numbered passive patch positions, visible cable paths and room/outlet labels. Support the actual current 8-port switch through configuration; planned hardware is not installed yet.
- Edit switch-to-patch and patch-to-outlet mapping explicitly; validate duplicates, allow spare/unpatched/unknown ports. Router uplink is separate from patch connections. Highlight a selected cable end-to-end. Show link speed, RX/TX rate and counters only where supported by verified SNMP data.
- Patch panel has no live telemetry; any displayed link status is derived from its mapped switch port and labeled as such. Multiple MACs behind a mesh node are normal. Never infer physical room from MAC alone.

## Visual system

Use SVG references as layout/style targets, not static screenshots in place of interactive components. Red #B92E3C for router/mesh identity (not error); slate #334155 for hardware; teal #70B5A2 for active link; gray #94A3B8 for inactive; amber #D97706 for stale/uncertain; distinct unknown label. Use text/icons in addition to color. Neutral canvas, readable typography, consistent 6–10 px radii, clear port labels and ample separation. Adapt to existing theme and mobile PWA; maintain contrast. On narrow screens allow pan/zoom and accessible detail list rather than shrinking labels to illegibility. Do not add a floor-plan tab by default.

## Implementation approach

Evaluate Foblex Flow first (Angular-native candidate), then AntV X6 or Cytoscape.js if necessary. Check current Angular/Node compatibility, license, maintenance, custom port anchors, orthogonal routing, grouping, layout persistence, touch and bundle impact. No library selected or verified yet. Prefer one maintained library if it meets both views; document decision and tradeoffs. Avoid a custom graph engine. Use local assets, no cloud service. Keep view models separate from source adapters and persisted wiring; stable IDs for devices, ports, edges and layout. Never expose router credentials in frontend.

## Shared device inventory and selection

Maintain a shared inventory of active and inactive FRITZ! hosts with stable internal IDs. Synchronize the original router name, reported addresses, unique MAC address, activity state, source and observation time from available observations. Retain devices that disappear from an observation or become unreachable. Preserve optional local display names independently of router names and support manual devices when router data is unavailable. Use a MAC address for reconciliation only when it is present and unambiguous. Never use an IP address as a persistent identity.

Use one searchable Angular device selector wherever an existing device can be associated with topology, switch ports, patch positions, outlets, rooms, monitoring or a future house overview. Display name, address and reported activity, and retain inactive choices. Support multiple devices behind a port or mesh device. Mark associations as observed, manual or inferred, and do not overwrite manual wiring during synchronization. The demo remains isolated until visual approval of live bindings.

## Optional house overview

Not required for release. Only consider existing libraries (e.g. Leaflet CRS.Simple with owner-provided image and markers) after core views are accepted and owner approves a small feasibility spike. No custom editor, automatic floor plan, heatmap or invented house layout. Drop entirely if integration is not straightforward.

## Delivery gates

1. Phase 0: inspect current workspace, roadmap, AGENTS.md, dependency compatibility and existing tests; report findings and proposed library. No production changes.
2. Obtain approval for a mock-data prototype of both views. Clearly label DEMO, include unknown/unpatched/stale states and a planned 16-port configuration. Use the SVGs as visual targets. No live bindings in this prototype.
3. Present actual browser screenshots at desktop (e.g. 1440x900) and mobile (390x844), plus interaction demo. Owner approves appearance before live bindings. Fix overlapping labels, clipped ports, crossed cables and inaccessible controls.
4. Integrate verified read-only TR-064/SNMP and persistent manual mapping according to roadmap phases. Preserve legacy monitoring and distinguish stale/unknown from offline. Do not imply per-device traffic from aggregate port counters.
5. Add deterministic Playwright screenshot baselines after owner approval, with fixed viewport, theme, fonts, fixture data and animations disabled. Test zoom, drag persistence, fit/reset, port selection, mapping validation, missing telemetry, mobile and legacy regression. No automatic baseline updates without review.

## Acceptance

Both views match reference hierarchy, device shapes, numbered ports, cable paths and visual density; all controls work with fixtures; no fake live status; physical and logical topology remain distinct; no production deployment until explicitly approved. Document deviations and unresolved hardware/API capabilities. The SVGs show illustrative mappings only, not a measured network.
