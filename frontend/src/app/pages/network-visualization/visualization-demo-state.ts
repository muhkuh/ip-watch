import { Injectable, signal } from '@angular/core';

import { createMappings, Mapping, SwitchSize, validateMapping } from './visualization-model';

@Injectable({ providedIn: 'root' })
export class VisualizationDemoState {
  private readonly profiles = signal<Record<SwitchSize, Mapping[]>>({ 8: createMappings(8), 16: createMappings(16) });
  readonly size = signal<SwitchSize>(16);

  mappings(): readonly Mapping[] {
    return this.profiles()[this.size()];
  }

  save(mapping: Mapping): ReturnType<typeof validateMapping> {
    const size = this.size();
    const problem = validateMapping(mapping, this.mappings(), size);
    if (problem) return problem;
    this.profiles.update((profiles) => ({
      ...profiles,
      [size]: profiles[size].map((entry) => entry.position === mapping.position ? mapping : entry)
    }));
    return null;
  }
}
