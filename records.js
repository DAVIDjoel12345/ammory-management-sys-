import { createHash } from 'node:crypto';

export const units = ['North Depot', 'Central Depot', 'South Depot'];
export const personnel = units.flatMap((unit, i) => [
  { id: 'SIM-' + (101 + i * 2), name: ['Amina Demo', 'Tari Demo', 'Chidi Demo'][i], unit },
  { id: 'SIM-' + (102 + i * 2), name: ['Ife Demo', 'Zainab Demo', 'Tomi Demo'][i], unit },
]);
export const assets = Array.from({ length: 250 }, (_, index) => ({
  id: 'TRN-' + String(index + 1).padStart(4, '0'),
  name: ['Training case', 'Practice kit', 'Display equipment'][index % 3],
  unit: units[index % 3],
}));

export const roles = {
  'Super Administrator': ['read', 'record', 'verify', 'review', 'report', 'audit', 'manageAssets', 'managePersonnel'],
  'Armoury Administrator': ['read', 'record', 'verify', 'review', 'report', 'manageAssets', 'managePersonnel'],
  'Stores Officer': ['read', 'record', 'verify'],
  'Supervising Officer': ['read', 'review', 'report'],
  Auditor: ['read', 'report', 'audit'],
  Personnel: ['read'],
};

export const trainingCategories = ['Training case', 'Practice kit', 'Display equipment'];

export function catalogue(events) {
  const registeredAssets = [];
  const registeredPersonnel = [];
  for (const { kind, unit, asset, person, name, category } of events) {
    if (kind === 'Training asset registered') registeredAssets.push({ id: asset, unit, name, category });
    if (kind === 'Fictional personnel registered') registeredPersonnel.push({ id: person, unit, name });
  }
  return {
    assets: [...registeredAssets.reverse(), ...assets.map(row => ({ ...row, category: row.name }))],
    personnel: [...registeredPersonnel.reverse(), ...personnel],
  };
}

export function seed() {
  return assets.slice(0, 50).map((asset, index) => ({
    id: 'REC-' + String(index + 1).padStart(4, '0'),
    at: new Date(Date.now() - index * 108e5).toISOString(),
    kind: index < 12 ? 'Sign-out' : 'Return',
    asset: asset.id,
    unit: asset.unit,
    person: personnel.find(person => person.unit === asset.unit).id,
    actor: 'Demo Records Office',
    condition: index < 5 ? 'Inspection required' : 'Serviceable',
    verification: index % 4 ? 'Verified' : 'Unverified',
    acknowledgement: true,
    remarks: 'Imported fictional training record',
  }));
}

export function digest(previous, body) {
  return createHash('sha256').update(previous + '\n' + body).digest('hex');
}

export function inScope(session, row) {
  return (!session.unit || session.unit === row.unit) &&
    (!session.person || session.person === (row.person ?? row.id));
}
