import type {
  CitizenAgent,
  CitizenAppearance,
  CitizenHairStyleId,
  CitizenLifeEvent,
  CitizenLifeEventCategory,
  CitizenOutfitStyleId,
  CitizenSkinToneId,
} from '../../types/game';

const SKIN_TONES: { id: CitizenSkinToneId; color: number }[] = [
  { id: 'claro', color: 0xf1c7ae },
  { id: 'oliva', color: 0xdfb08c },
  { id: 'pardo', color: 0xb57954 },
  { id: 'escuro', color: 0x6e442b },
];

const HAIR_STYLES: CitizenHairStyleId[] = ['curto', 'medio', 'coque', 'cacheado', 'careca'];

const NATURAL_HAIR_COLORS = [
  0x1d1714,
  0x2d1e17,
  0x462d1e,
  0x654128,
  0x8b6036,
  0x24201f,
];

const ELDER_HAIR_COLORS = [0xb6b2ac, 0x9b958e, 0xd4d0ca, 0x5d5752];

const PANTS_COLORS = [
  0x24344d,
  0x334155,
  0x3f3f46,
  0x4a5240,
  0x574636,
  0x1f2937,
];

const SHOES_COLORS = [0x1c1917, 0x3b2a1e, 0xc7c2ba, 0x292524];

export function buildCitizenAppearance(
  c: Pick<CitizenAgent, 'age' | 'shirtColor' | 'appearanceSeed' | 'profession' | 'scheduleProfile' | 'personality'>,
  index: number,
): CitizenAppearance {
  const seed = Math.abs(Math.floor(c.appearanceSeed ?? (index * 97 + c.age * 13)));
  const ageVariant: CitizenAppearance['ageVariant'] =
    c.age < 17 ? 'youth' : c.age >= 63 ? 'elder' : 'adult';

  const skinPick = SKIN_TONES[seed % SKIN_TONES.length];

  let hairStyle: CitizenHairStyleId = HAIR_STYLES[(seed >>> 2) % HAIR_STYLES.length];
  if (ageVariant === 'youth' && hairStyle === 'careca') {
    hairStyle = 'cacheado';
  }

  const hairPool = ageVariant === 'elder' ? ELDER_HAIR_COLORS : NATURAL_HAIR_COLORS;
  const hairColor = hairPool[(seed >>> 3) % hairPool.length];
  const pantsColor = PANTS_COLORS[(seed >>> 4) % PANTS_COLORS.length];
  const shoesColor = SHOES_COLORS[(seed >>> 5) % SHOES_COLORS.length];

  let outfitStyle: CitizenOutfitStyleId = 'casual';
  if (c.scheduleProfile === 'saude' || c.scheduleProfile === 'comerciante') {
    outfitStyle = 'uniforme';
  } else if (c.scheduleProfile === 'empresario' || c.scheduleProfile === 'servidor') {
    outfitStyle = 'social';
  } else if (c.personality === 'aventureiro' || ageVariant === 'youth') {
    outfitStyle = seed % 2 === 0 ? 'esportivo' : 'casual';
  }

  const heightScale = 0.94 + ((seed % 13) / 12) * 0.12;

  return {
    skinTone: skinPick.id,
    skinColor: skinPick.color,
    hairStyle,
    hairColor,
    shirtColor: c.shirtColor ?? 0x2563eb,
    pantsColor,
    shoesColor,
    outfitStyle,
    heightScale,
    ageVariant,
  };
}

const MILESTONE_CATEGORIES = new Set<CitizenLifeEventCategory>([
  'moradia',
  'trabalho',
  'economia',
  'cidade',
]);

function formatCitizenLifeEventLine(entry: CitizenLifeEvent): string {
  const monthLabel = entry.month ?? 1;
  return `Ano ${entry.year} • Mês ${monthLabel} • Dia ${entry.day}: ${entry.text}`;
}

export function recordCitizenLifeEvent(
  c: CitizenAgent,
  event: {
    day: number;
    month?: number;
    year: number;
    category: CitizenLifeEventCategory;
    text: string;
  },
): void {
  if (!c.lifeEvents) c.lifeEvents = [];
  if (!c.history) c.history = [];

  const normalizedDay = Math.max(1, event.day);
  const normalizedMonth = event.month !== undefined ? Math.max(1, event.month) : 1;
  const normalizedYear = Math.max(1, event.year);

  const duplicate = c.lifeEvents.some(
    (e) =>
      e.year === normalizedYear &&
      (e.month ?? 1) === normalizedMonth &&
      e.day === normalizedDay &&
      e.category === event.category &&
      e.text === event.text,
  );
  if (duplicate) return;

  const entry: CitizenLifeEvent = {
    day: normalizedDay,
    month: normalizedMonth,
    year: normalizedYear,
    category: event.category,
    text: event.text,
  };

  c.lifeEvents.push(entry);
  if (c.lifeEvents.length > 14) {
    // Evict oldest routine/social entries first so repetitive everyday chats never erase major life milestones
    while (c.lifeEvents.length > 14) {
      const routineIdx = c.lifeEvents.findIndex((e) => !MILESTONE_CATEGORIES.has(e.category));
      if (routineIdx >= 0 && routineIdx < c.lifeEvents.length - 1) {
        c.lifeEvents.splice(routineIdx, 1);
      } else {
        c.lifeEvents.shift();
      }
    }
  }

  c.history = c.lifeEvents.map(formatCitizenLifeEventLine);
}
