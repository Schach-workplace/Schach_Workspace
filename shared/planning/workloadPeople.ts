import type { PlanningPerson } from './types';

export const PEOPLE_PER_PAGE = 25;
export const capacityBands = {
  all: 'All loads',
  under: 'Under 85%',
  near: '85-100%',
  over: 'Over 100%',
  unknown: 'No capacity',
} as const;
export type CapacityBand = keyof typeof capacityBands;
export const capacityOptions = Object.keys(capacityBands) as CapacityBand[];

type Employee = { id: string; employeeId?: string; departmentId?: string };
type Week = { people: readonly PlanningPerson[] };

function normalize(value: string) {
  return value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function band(person: PlanningPerson): CapacityBand {
  if (person.utilization == null) return 'unknown';
  if (person.utilization > 100) return 'over';
  return person.utilization >= 85 ? 'near' : 'under';
}

// Only the planning response can introduce a row. The directory adds search terms for visible IDs.
export function capacityIndex(
  weeks: readonly Week[],
  directory: readonly Employee[],
  departments: readonly { id: string; name: string }[],
) {
  const employees = new Map(directory.map(p => [p.id, p]));
  const names = new Map(departments.map(d => [d.id, d.name]));
  const people = new Map<string, { id: string; name: string; terms: string; bands: Set<CapacityBand> }>();
  const cells = weeks.map(week => {
    const byId = new Map<string, PlanningPerson>();
    for (const p of week.people) {
      byId.set(p.id, p);
      if (!people.has(p.id)) {
        const employee = employees.get(p.id);
        const department = names.get(employee?.departmentId ?? '');
        const terms = normalize([p.name, employee?.employeeId, department].join(' '));
        people.set(p.id, { id: p.id, name: p.name, terms, bands: new Set() });
      }
      people.get(p.id)!.bands.add(band(p));
    }
    return byId;
  });
  const rows = Array.from(people.values());
  return {
    cells,
    total: rows.length,
    matches(query: string, status: CapacityBand) {
      const words = normalize(query).split(/\s+/).filter(Boolean);
      return rows.filter(p => (status === 'all' || p.bands.has(status)) && words.every(word => p.terms.includes(word)));
    },
  };
}
