import { isBuildingUsable } from '../civic/civicEngine';
import { BUILDING_CATALOG, CitizenAgent, Household, TileData } from '../../types/game';
import { tileKey } from '../navigation/obstacleSystem';
import { createEmptyDebtBreakdown } from '../society/socialConfig';
import { recordCitizenLifeEvent } from './citizenHistory';

const SURNAMES = [
  'Silva',
  'Santos',
  'Oliveira',
  'Souza',
  'Pereira',
  'Costa',
  'Rodrigues',
  'Almeida',
  'Nascimento',
  'Lima',
  'Araújo',
  'Fernandes',
  'Carvalho',
  'Gomes',
  'Martins',
  'Rocha',
];

export function getResidenceCapacity(tile: TileData): number {
  const b = tile.building;
  if (!b || !isBuildingUsable(tile)) return 0;
  if (b.constructionStage && b.constructionStage !== 'operational') return 0;
  if ((b.condition ?? 100) < 15 || b.conservationState === 'abandonado') return 0;
  const def = BUILDING_CATALOG[b.type];
  // Shelters (abrigo_municipal) have housingCapacity: 0 so they never mask permanent housing deficit
  if (!def || def.category !== 'residential' || def.housingCapacity <= 0) return 0;
  const levelMult = b.level === 1 ? 1 : b.level === 2 ? 1.3 : 1.65;
  const conditionMult = (b.condition ?? 100) < 35 ? 0.7 : 1;
  return Math.max(2, Math.round((def.housingCapacity * levelMult * conditionMult) / 8));
}

export interface ReconcileHouseholdsOptions {
  includeUnhoused?: boolean;
}

/**
 * Reconciles Household entities & strictly enforces residential capacity limits.
 * Households represent family units decoupled from physical buildings:
 * - No artificial 3-member cap
 * - Never merges unrelated strangers who happen to share a building
 * - Preserves family householdId across moves, homelessness, and shelters
 * - Enforces strict 1-household-per-citizen invariant
 */
export function reconcileHouseholds(
  tiles: TileData[],
  citizens: CitizenAgent[],
  existingHouseholds: Household[],
  day = 1,
  year = 1,
  options: ReconcileHouseholdsOptions = {},
  month = 1,
): Household[] {
  const { includeUnhoused = false } = options;
  const residences = new Map<string, { tile: TileData; cap: number; currentIds: string[] }>();

  for (const tile of tiles) {
    const cap = getResidenceCapacity(tile);
    if (cap > 0 && tile.building) {
      residences.set(tile.building.id, { tile, cap, currentIds: [] });
    }
  }

  const citizensById = new Map(citizens.map((c) => [c.id, c]));
  const existingById = new Map<string, Household>();
  const claimedMemberIds = new Set<string>();

  for (const h of existingHouseholds) {
    const cleanMembers: string[] = [];
    for (const id of h.memberIds) {
      if (citizensById.has(id) && !claimedMemberIds.has(id)) {
        cleanMembers.push(id);
        claimedMemberIds.add(id);
        const cit = citizensById.get(id)!;
        cit.householdId = h.id;
      }
    }
    if (cleanMembers.length > 0) {
      existingById.set(h.id, { ...h, memberIds: cleanMembers });
    }
  }

  // Ensure any remaining citizen with a pre-assigned householdId joins/forms a stable hh_fam_* ID
  for (const c of citizens) {
    if (claimedMemberIds.has(c.id)) continue;
    const surname = c.name.split(' ').slice(-1)[0] || SURNAMES[0];
    const hhId = c.householdId || `hh_fam_${c.id}`;
    const target = existingById.get(hhId);
    if (target) {
      target.memberIds.push(c.id);
    } else {
      existingById.set(hhId, {
        id: hhId,
        surname,
        residenceBuildingId: c.residenceBuildingId ?? null,
        homeTileKey: c.homeTileKey ?? null,
        memberIds: [c.id],
        monthlyRent: 0,
        happiness: c.happiness,
        occupancyMode: c.residenceBuildingId ? 'alugada' : 'sem_moradia',
        housingStatus: c.residenceBuildingId ? 'estavel' : 'sem_moradia',
      });
    }
    c.householdId = hhId;
    claimedMemberIds.add(c.id);
  }

  // First pass: validate existing citizen -> residence links strictly within capacity
  for (const c of citizens) {
    const hadPreviousResidence = Boolean(c.residenceBuildingId);
    let validRes = c.residenceBuildingId ? residences.get(c.residenceBuildingId) : undefined;
    if (!validRes && c.homeTileKey) {
      for (const entry of residences.values()) {
        if (tileKey(entry.tile.x, entry.tile.z) === c.homeTileKey) {
          validRes = entry;
          break;
        }
      }
    }

    if (validRes && validRes.currentIds.length < validRes.cap) {
      validRes.currentIds.push(c.id);
      c.residenceBuildingId = validRes.tile.building!.id;
      c.homeTileKey = tileKey(validRes.tile.x, validRes.tile.z);
    } else {
      c.residenceBuildingId = null;
      c.homeTileKey = null;
      if (hadPreviousResidence) {
        recordCitizenLifeEvent(c, {
          day,
          month,
          year,
          category: 'moradia',
          text: 'Perdeu moradia após demolição ou redução de vagas.',
        });
      }
    }
  }

  // Second pass: place intact unhoused households together whenever possible
  // Prioritize families without shelter or currently sheltered trying to regain permanent housing
  const orderedHouseholds = Array.from(existingById.values());
  for (const hh of orderedHouseholds) {
    const members = hh.memberIds
      .map((id) => citizensById.get(id))
      .filter((c): c is CitizenAgent => Boolean(c));
    if (members.length === 0) continue;

    // Respect eviction freeze if household has active arrears crisis >= 4 months and no social housing yet
    const isEvictedFromMarket = (hh.arrearsMonths ?? 0) >= 4 && hh.housingStatus === 'sem_moradia';

    // Check if any member already has a valid residence
    const housedMember = members.find((m) => m.residenceBuildingId);
    if (housedMember?.residenceBuildingId) {
      const sharedRes = residences.get(housedMember.residenceBuildingId);
      for (const m of members) {
        if (m.residenceBuildingId) continue;
        if (sharedRes && sharedRes.currentIds.length < sharedRes.cap) {
          sharedRes.currentIds.push(m.id);
          m.residenceBuildingId = sharedRes.tile.building!.id;
          m.homeTileKey = tileKey(sharedRes.tile.x, sharedRes.tile.z);
          m.needs.housing = Math.max(m.needs.housing, 72);
        }
      }
      continue;
    }

    // Whole household is unhoused; try to find a single unit with enough room for the intact family
    let targetRes: { tile: TileData; cap: number; currentIds: string[] } | undefined;
    const reservedForAnotherFamily = (tile: TileData) => {
      const owner = tile.building?.builderHouseholdId;
      const family = owner ? existingById.get(owner) : undefined;
      return family && family.id !== hh.id && !family.residenceBuildingId;
    };
    // Prefer conjunto_habitacional for vulnerable/evicted/sheltered households
    const isVulnerable =
      isEvictedFromMarket ||
      hh.occupancyMode === 'abrigo' ||
      (hh.vulnerabilityScore ?? 0) >= 50 ||
      hh.povertyLevel === 'pobre' ||
      hh.povertyLevel === 'pobreza_extrema';

    for (const res of residences.values()) {
      const freeSlots = res.cap - res.currentIds.length;
      if (freeSlots <= 0 || reservedForAnotherFamily(res.tile)) continue;
      const bType = res.tile.building?.type;
      if (isEvictedFromMarket && bType !== 'conjunto_habitacional' && bType !== 'casa_popular') {
        continue;
      }
      if (freeSlots >= members.length) {
        if (res.tile.building?.builderHouseholdId === hh.id) {
          targetRes = res;
          break;
        }
        if (isVulnerable && bType === 'conjunto_habitacional') {
          targetRes = res;
          break;
        }
        if (!targetRes) targetRes = res;
      }
    }

    // Fallback: partial fit if family is larger than remaining slots in any single building
    if (!targetRes && !isEvictedFromMarket) {
      for (const res of residences.values()) {
        if (res.currentIds.length < res.cap && !reservedForAnotherFamily(res.tile)) {
          targetRes = res;
          break;
        }
      }
    }

    if (targetRes) {
      for (const m of members) {
        if (targetRes.currentIds.length < targetRes.cap) {
          targetRes.currentIds.push(m.id);
          m.residenceBuildingId = targetRes.tile.building!.id;
          m.homeTileKey = tileKey(targetRes.tile.x, targetRes.tile.z);
          m.needs.housing = Math.max(m.needs.housing, 72);
          recordCitizenLifeEvent(m, {
            day,
            month,
            year,
            category: 'moradia',
            text:
              targetRes.tile.building?.type === 'conjunto_habitacional'
                ? 'Família ingressou em habitação de interesse social.'
                : 'Mudou-se para nova moradia no bairro.',
          });
        }
      }
      if (targetRes.tile.building?.type === 'conjunto_habitacional') {
        hh.occupancyMode = 'habitacao_social';
        hh.shelterBuildingId = null;
        hh.housingStatus = 'estavel';
      } else if (targetRes.tile.building?.builderHouseholdId === hh.id) {
        hh.occupancyMode = 'financiada';
        hh.shelterBuildingId = null;
        hh.housingStatus = 'estavel';
      } else if (hh.occupancyMode === 'sem_moradia' || hh.occupancyMode === 'abrigo') {
        hh.occupancyMode = 'alugada';
        hh.shelterBuildingId = null;
        hh.housingStatus = 'estavel';
      }
    } else {
      for (const m of members) {
        m.needs.housing = Math.min(m.needs.housing, hh.shelterBuildingId ? 42 : 22);
      }
    }
  }

  // Final pass: materialize intact Household records
  const finalHouseholds: Household[] = [];
  for (const prev of orderedHouseholds) {
    const members = prev.memberIds
      .map((id) => citizensById.get(id))
      .filter((c): c is CitizenAgent => Boolean(c));
    if (members.length === 0) continue;

    const primaryResId = members.find((m) => m.residenceBuildingId)?.residenceBuildingId ?? null;
    const primaryTileKey = members.find((m) => m.homeTileKey)?.homeTileKey ?? null;

    if (!primaryResId && !includeUnhoused) {
      continue;
    }

    const resEntry = primaryResId ? residences.get(primaryResId) : undefined;
    const isSocialHousing = resEntry?.tile.building?.type === 'conjunto_habitacional';
    const hasShelter = !primaryResId && Boolean(prev.shelterBuildingId);

    const occupancyMode = primaryResId
      ? isSocialHousing
        ? 'habitacao_social'
        : prev.occupancyMode === 'sem_moradia' || prev.occupancyMode === 'abrigo' || !prev.occupancyMode
          ? 'alugada'
          : prev.occupancyMode
      : hasShelter
        ? 'abrigo'
        : 'sem_moradia';

    const housingStatus = primaryResId
      ? prev.housingStatus === 'sem_moradia' || prev.housingStatus === 'abrigada' || !prev.housingStatus
        ? 'estavel'
        : prev.housingStatus
      : hasShelter
        ? 'abrigada'
        : 'sem_moradia';

    const avgHappiness = Math.round(
      members.reduce((acc, m) => acc + m.happiness, 0) / members.length,
    );

    const stableId = prev.id.startsWith('hh_fam_') ? prev.id : prev.id;
    for (const m of members) {
      m.householdId = stableId;
    }

    finalHouseholds.push({
      ...prev,
      id: stableId,
      residenceBuildingId: primaryResId,
      homeTileKey: primaryTileKey,
      shelterBuildingId: primaryResId ? null : prev.shelterBuildingId ?? null,
      occupancyMode,
      housingStatus,
      monthlyRent: primaryResId
        ? prev.monthlyRent || (resEntry ? Math.round(resEntry.tile.landValue * 0.015) : 0)
        : 0,
      housingCost: primaryResId ? prev.housingCost ?? prev.monthlyRent : 0,
      debtBreakdown: prev.debtBreakdown ?? createEmptyDebtBreakdown(),
      arrearsBreakdown: prev.arrearsBreakdown ?? createEmptyDebtBreakdown(),
      happiness: avgHappiness,
    });
  }

  return finalHouseholds;
}

/**
 * Splits departing members from a household into a new independent family unit.
 * Preserves 1-household-per-citizen invariant and splits reserves proportionally.
 */
export function splitHousehold(params: {
  households: Household[];
  citizens: CitizenAgent[];
  sourceHouseholdId: string;
  departingMemberIds: string[];
  newSurname?: string;
}): { households: Household[]; newHousehold: Household | null } {
  const { households, citizens, sourceHouseholdId, departingMemberIds, newSurname } = params;
  const source = households.find((h) => h.id === sourceHouseholdId);
  if (!source) return { households, newHousehold: null };

  const departSet = new Set(departingMemberIds.filter((id) => source.memberIds.includes(id)));
  if (departSet.size === 0 || departSet.size >= source.memberIds.length) {
    return { households, newHousehold: null };
  }

  const totalMembers = source.memberIds.length;
  const shareRatio = departSet.size / totalMembers;
  const reservesTransferred = Math.round((source.reserves ?? 0) * shareRatio);

  const remainingIds = source.memberIds.filter((id) => !departSet.has(id));
  const departingIds = Array.from(departSet);
  const firstDeparting = citizens.find((c) => c.id === departingIds[0]);
  const fallbackSurname = firstDeparting?.name.split(' ').slice(-1)[0] || source.surname;

  const newHhId = `hh_fam_split_${departingIds[0]}`;
  const updatedSource: Household = {
    ...source,
    memberIds: remainingIds,
    reserves: Math.max(0, (source.reserves ?? 0) - reservesTransferred),
  };

  const newHousehold: Household = {
    id: newHhId,
    surname: newSurname || fallbackSurname,
    residenceBuildingId: source.residenceBuildingId,
    homeTileKey: source.homeTileKey,
    shelterBuildingId: source.shelterBuildingId ?? null,
    memberIds: departingIds,
    monthlyRent: 0,
    reserves: reservesTransferred,
    debt: 0,
    arrears: 0,
    debtBreakdown: createEmptyDebtBreakdown(),
    arrearsBreakdown: createEmptyDebtBreakdown(),
    occupancyMode: source.occupancyMode ?? 'alugada',
    housingStatus: source.housingStatus ?? 'estavel',
    happiness: firstDeparting?.happiness ?? 70,
  };

  for (const c of citizens) {
    if (departSet.has(c.id)) {
      c.householdId = newHhId;
    }
  }

  return {
    households: [
      ...households.map((h) => (h.id === sourceHouseholdId ? updatedSource : h)),
      newHousehold,
    ],
    newHousehold,
  };
}

/**
 * Merges `sourceHouseholdId` into `targetHouseholdId` cleanly, pooling members,
 * reserves, debt, and arrears while enforcing 1-household-per-citizen.
 */
export function mergeHouseholds(params: {
  households: Household[];
  citizens: CitizenAgent[];
  targetHouseholdId: string;
  sourceHouseholdId: string;
}): { households: Household[]; mergedHousehold: Household | null } {
  const { households, citizens, targetHouseholdId, sourceHouseholdId } = params;
  if (targetHouseholdId === sourceHouseholdId) {
    return { households, mergedHousehold: null };
  }
  const target = households.find((h) => h.id === targetHouseholdId);
  const source = households.find((h) => h.id === sourceHouseholdId);
  if (!target || !source) return { households, mergedHousehold: null };

  const combinedIds = Array.from(new Set([...target.memberIds, ...source.memberIds]));
  const mergeBreakdown = (a?: Household['debtBreakdown'], b?: Household['debtBreakdown']) => {
    const out = createEmptyDebtBreakdown();
    const keys = Object.keys(out) as Array<keyof typeof out>;
    for (const k of keys) {
      out[k] = (a?.[k] ?? 0) + (b?.[k] ?? 0);
    }
    return out;
  };

  const mergedHousehold: Household = {
    ...target,
    memberIds: combinedIds,
    reserves: (target.reserves ?? 0) + (source.reserves ?? 0),
    debt: (target.debt ?? 0) + (source.debt ?? 0),
    arrears: (target.arrears ?? 0) + (source.arrears ?? 0),
    debtBreakdown: mergeBreakdown(target.debtBreakdown, source.debtBreakdown),
    arrearsBreakdown: mergeBreakdown(target.arrearsBreakdown, source.arrearsBreakdown),
    arrearsMonths: Math.max(target.arrearsMonths ?? 0, source.arrearsMonths ?? 0),
  };

  for (const c of citizens) {
    if (source.memberIds.includes(c.id) || target.memberIds.includes(c.id)) {
      c.householdId = mergedHousehold.id;
      c.residenceBuildingId = mergedHousehold.residenceBuildingId;
      c.homeTileKey = mergedHousehold.homeTileKey;
    }
  }

  return {
    households: households
      .filter((h) => h.id !== sourceHouseholdId)
      .map((h) => (h.id === targetHouseholdId ? mergedHousehold : h)),
    mergedHousehold,
  };
}
