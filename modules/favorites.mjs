export function starKeyOf(row) {
  if (!row) return '';
  if (row.agentSlug || row.codingAgentIndex != null) return 'agent:' + row.id;
  if (row.mediaKind) return String(row.id);
  return String(row.slug || row.id);
}

// Legacy agent favorites represented every variant of a tool. Preserve its
// current variants, but a new model added to that tool must not inherit a star.
export function migrateStars(keys, snapshot) {
  const legacy = new Set(keys);
  const models = new Set([...(snapshot.models || []),...(snapshot.cyberModels || []),
    ...(snapshot.decisionModels || [])].map(starKeyOf));
  let changed = false;
  for (const row of snapshot.codingAgents || []) {
    if (!row.slug || !legacy.has(row.slug)) continue;
    if (!models.has(row.slug)) changed = keys.delete(row.slug) || changed;
    const id = starKeyOf(row);
    if (!keys.has(id)) {
      keys.add(id);
      changed = true;
    }
  }
  return changed;
}
