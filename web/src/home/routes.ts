export const SLOTS = ['home', 'mail', 'calendar', 'tasks', 'goals', 'screen', 'settings'] as const;
export type Slot = (typeof SLOTS)[number];

export function canonicalHash(hash: string): string {
  const [name, id] = hash.replace(/^#\/?/, '').split('/');
  switch (name) {
    case 'dashboard': return id ? '#tasks/' + id : '#home';
    case 'items': return id ? '#tasks/' + id : '#tasks';
    case 'project': return id ? '#tasks/project/' + id : '#tasks';
    case 'screentime': return '#screen';
    default: return hash;
  }
}
export function homeSlot(hash: string): Slot {
  const name = canonicalHash(hash).replace(/^#\/?/, '').split('/')[0] as Slot;
  return SLOTS.includes(name) ? name : 'home';
}
