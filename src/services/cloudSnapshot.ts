const FORMAT = 'city-json-v1';
const MAX_SNAPSHOT_BYTES = 900_000;

function validateSnapshot(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      !Array.isArray((value as Record<string, unknown>).tiles)) {
    throw new Error('Save inválido: os dados da cidade não foram reconhecidos.');
  }
  return value as Record<string, unknown>;
}

/** Firestore-safe map: JSON preserves nested routes and removes optional undefined fields. */
export function encodeCloudSnapshot(snapshot: Record<string, unknown>): Record<string, unknown> {
  validateSnapshot(snapshot);
  const json = JSON.stringify(snapshot, (_key, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new Error('A cidade contém valores inválidos. O save local foi mantido; recarregue e tente novamente.');
    }
    return value;
  });
  if (new TextEncoder().encode(json).byteLength > MAX_SNAPSHOT_BYTES) {
    throw new Error('Esta cidade excede o tamanho suportado pelo save na nuvem. O save local continua disponível.');
  }
  return { format: FORMAT, json };
}

export function decodeCloudSnapshot(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const envelope = value as Record<string, unknown>;
    if (envelope.format === FORMAT) {
      if (typeof envelope.json !== 'string') throw new Error('Save na nuvem corrompido.');
      try {
        return validateSnapshot(JSON.parse(envelope.json));
      } catch {
        throw new Error('Save na nuvem corrompido. O save local não foi substituído.');
      }
    }
  }
  // Compatibility with the original Firestore map format.
  return validateSnapshot(value);
}
