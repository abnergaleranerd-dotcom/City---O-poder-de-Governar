import {
  BUILDING_CATALOG,
  CitizenAgent,
  CityIndicators,
  EconomyState,
  MayorObjective,
  TileData,
  Workplace,
} from '../../types/game';

function clampProgress(initialValue: number, currentValue: number, targetValue: number): number {
  if (currentValue >= targetValue) return 100;
  const span = targetValue - initialValue;
  if (span <= 0) return currentValue >= targetValue ? 100 : 0;
  const ratio = (currentValue - initialValue) / span;
  return Math.max(0, Math.min(99, Math.round(ratio * 100)));
}

function isBuildingOperationalForObjectives(
  tile: TileData,
  economy?: EconomyState,
  workplaceByBuildingId?: Map<string, Workplace>,
): { operational: boolean; effectiveScale: number } {
  const b = tile.building;
  if (!b) return { operational: false, effectiveScale: 0 };
  if (b.constructionStage && b.constructionStage !== 'operational') {
    return { operational: false, effectiveScale: 0 };
  }
  if ((b.condition ?? 100) < 15 || b.conservationState === 'abandonado') {
    return { operational: false, effectiveScale: 0 };
  }

  const def = BUILDING_CATALOG[b.type];
  const hasRoad =
    def.isRoad || def.id === 'rede_energia' || def.id === 'saneamento' || b.connectedRoad;
  const hasPower = def.powerDemand === 0 || b.powered;
  const hasWater = def.waterDemand === 0 || b.watered;
  if (!hasRoad || !hasPower || !hasWater) {
    return { operational: false, effectiveScale: 0 };
  }

  if ((b.type === 'posto_saude' || b.type === 'hospital') && (economy?.budgetHealth ?? 1) < 0.25) {
    return { operational: false, effectiveScale: 0 };
  }
  if ((b.type === 'delegacia' || b.type === 'bombeiros') && (economy?.budgetSafety ?? 1) < 0.25) {
    return { operational: false, effectiveScale: 0 };
  }

  if (workplaceByBuildingId && def.jobsProvided > 0) {
    const wp = workplaceByBuildingId.get(b.id);
    if (wp && !wp.operational) {
      return { operational: false, effectiveScale: 0 };
    }
  }

  const conditionFactor = b.condition >= 50 ? 1 : Math.max(0.25, b.condition / 100);
  return { operational: true, effectiveScale: conditionFactor };
}

function computeTileMetricsForObjectives(
  tiles: TileData[],
  indicators: CityIndicators,
  economy?: EconomyState,
  workplaces?: Workplace[],
) {
  let healthBuildings = 0;
  let safetyBuildings = 0;
  let housingCapacityFromTiles = 0;
  let jobsFromTiles = 0;
  let leisureSpaces = 0;

  const workplaceByBuildingId =
    workplaces && workplaces.length > 0
      ? new Map(workplaces.map((w) => [w.buildingId, w]))
      : undefined;

  for (let i = 0; i < tiles.length; i++) {
    const tile = tiles[i];
    const b = tile.building;
    if (!b) continue;
    const { operational, effectiveScale } = isBuildingOperationalForObjectives(
      tile,
      economy,
      workplaceByBuildingId,
    );
    if (!operational) continue;

    const def = BUILDING_CATALOG[b.type];
    const lvlMult = b.level === 3 ? 2.2 : b.level === 2 ? 1.55 : 1;
    housingCapacityFromTiles += Math.round(def.housingCapacity * lvlMult * effectiveScale);
    jobsFromTiles += Math.round(def.jobsProvided * lvlMult * effectiveScale);
    if (b.type === 'posto_saude' || b.type === 'hospital') healthBuildings += 1;
    if (b.type === 'delegacia' || b.type === 'bombeiros') safetyBuildings += 1;
    if (def.category === 'leisure') leisureSpaces += 1;
  }

  return {
    healthBuildings,
    safetyBuildings,
    housingCapacity: housingCapacityFromTiles,
    jobsTotal: jobsFromTiles,
    leisureSpaces,
    qualityOfLife: Math.round(indicators.qualityOfLife),
    housingDeficit: Math.max(0, Math.round(indicators.population - housingCapacityFromTiles)),
    unmetHealth: indicators.unmetNeeds?.health ?? 0,
  };
}

export function createInitialMayorObjectives(
  tiles: TileData[],
  indicators: CityIndicators,
  citizens: CitizenAgent[],
  economy?: EconomyState,
  workplaces?: Workplace[],
): MayorObjective[] {
  const m = computeTileMetricsForObjectives(tiles, indicators, economy, workplaces);
  const unemployedCitizens = citizens.filter(
    (c) => c.age >= 18 && c.age < 64 && !c.employedAtId,
  ).length;

  const healthTarget = Math.max(1, m.healthBuildings > 0 ? m.healthBuildings : 1);
  const safetyTarget = Math.max(1, m.safetyBuildings > 0 ? m.safetyBuildings : 1);
  const housingTarget = Math.max(520, m.housingCapacity + 80);
  const jobsTarget = Math.max(280, m.jobsTotal + 40);
  const qolTarget = Math.max(78, m.qualityOfLife + 4);

  const defs: Omit<MayorObjective, 'progress' | 'completed'>[] = [
    {
      id: 'obj_health_ubs',
      title: 'Instalar Posto de Saúde (UBS)',
      motivation:
        m.unmetHealth > 0
          ? `${m.unmetHealth} moradores aguardam atendimento médico local no bairro.`
          : 'O Bairro Piloto ainda não possui unidade de saúde própria para atendimento primário.',
      category: 'health',
      initialValue: m.healthBuildings,
      currentValue: m.healthBuildings,
      targetValue: healthTarget,
      estimatedCost: BUILDING_CATALOG.posto_saude.cost,
      consequences: 'Eleva cobertura de saúde, reduz absenteísmo e fortalece a aprovação municipal.',
      rewardClaimed: m.healthBuildings >= healthTarget,
    },
    {
      id: 'obj_safety_precinct',
      title: 'Implantar Delegacia & Guarda Municipal',
      motivation:
        'Ampliar a prevenção urbana antes da expansão do bairro protege moradores e comércios.',
      category: 'infrastructure',
      initialValue: m.safetyBuildings,
      currentValue: m.safetyBuildings,
      targetValue: safetyTarget,
      estimatedCost: BUILDING_CATALOG.delegacia.cost,
      consequences: 'Aumenta segurança local, reduz risco de ocorrências e valoriza imóveis vizinhos.',
      rewardClaimed: m.safetyBuildings >= safetyTarget,
    },
    {
      id: 'obj_housing_expansion',
      title: `Expandir Moradias (${housingTarget} vagas)`,
      motivation:
        m.housingDeficit > 0
          ? `Há déficit imediato de ${m.housingDeficit} vagas habitacionais na cidade.`
          : 'Prepare novas residências conectadas às vias para absorver o crescimento populacional.',
      category: 'housing',
      initialValue: m.housingCapacity,
      currentValue: m.housingCapacity,
      targetValue: housingTarget,
      estimatedCost: BUILDING_CATALOG.casa_media.cost * 2,
      consequences: 'Aumenta a arrecadação de IPTU, evita ocupações irregulares e estabiliza aluguéis.',
      rewardClaimed: m.housingCapacity >= housingTarget && m.housingDeficit === 0,
    },
    {
      id: 'obj_jobs_growth',
      title: `Gerar ${jobsTarget} Postos de Trabalho`,
      motivation:
        unemployedCitizens > 0
          ? `${unemployedCitizens} moradores em idade ativa ainda buscam colocação no bairro.`
          : 'Fortaleça o comércio e os serviços locais para sustentar o emprego formal.',
      category: 'jobs',
      initialValue: m.jobsTotal,
      currentValue: m.jobsTotal,
      targetValue: jobsTarget,
      estimatedCost: BUILDING_CATALOG.padaria.cost + BUILDING_CATALOG.mercado.cost,
      consequences: 'Reduz o desemprego, amplia a renda familiar e eleva a receita de ISS.',
      rewardClaimed: m.jobsTotal >= jobsTarget,
    },
    {
      id: 'obj_quality_of_life',
      title: `Qualidade de Vida em ${qolTarget}%`,
      motivation:
        'Equilibre áreas verdes, serviços essenciais e mobilidade para consolidar o bem-estar urbano.',
      category: 'leisure',
      initialValue: m.qualityOfLife,
      currentValue: m.qualityOfLife,
      targetValue: qolTarget,
      estimatedCost: BUILDING_CATALOG.praca.cost,
      consequences: 'Eleva a felicidade dos cidadãos, atrai novos moradores e aumenta a popularidade.',
      rewardClaimed: m.qualityOfLife >= qolTarget,
    },
  ];

  return defs.map((d) => {
    const completed =
      d.id === 'obj_housing_expansion'
        ? d.currentValue >= d.targetValue && m.housingDeficit === 0
        : d.currentValue >= d.targetValue;
    return {
      ...d,
      progress: completed ? 100 : clampProgress(d.initialValue, d.currentValue, d.targetValue),
      completed,
    };
  });
}

export function reconcileMayorObjectives(
  existing: MayorObjective[] | undefined,
  tiles: TileData[],
  indicators: CityIndicators,
  citizens: CitizenAgent[],
  economy?: EconomyState,
  grantRewards = true,
  workplaces?: Workplace[],
): {
  objectives: MayorObjective[];
  newlyCompleted: MayorObjective[];
  treasuryReward: number;
  popularityReward: number;
} {
  const base =
    existing && existing.length > 0
      ? existing
      : createInitialMayorObjectives(tiles, indicators, citizens, economy, workplaces);
  const m = computeTileMetricsForObjectives(tiles, indicators, economy, workplaces);
  const unemployedCitizens = citizens.filter(
    (c) => c.age >= 18 && c.age < 64 && !c.employedAtId,
  ).length;

  const newlyCompleted: MayorObjective[] = [];
  let treasuryReward = 0;
  let popularityReward = 0;

  const objectives: MayorObjective[] = base.map((obj) => {
    let currentValue = obj.currentValue;
    let motivation = obj.motivation;

    switch (obj.id) {
      case 'obj_health_ubs':
        currentValue = m.healthBuildings;
        if (m.healthBuildings >= obj.targetValue) {
          motivation = 'Rede básica de saúde em operação atendendo os moradores do município.';
        } else if (m.unmetHealth > 0) {
          motivation = `${m.unmetHealth} moradores aguardam atendimento médico local no bairro.`;
        } else {
          motivation = 'Instale e conecte uma UBS com energia, água e via pública em operação.';
        }
        break;
      case 'obj_safety_precinct':
        currentValue = m.safetyBuildings;
        if (m.safetyBuildings >= obj.targetValue) {
          motivation = 'Policiamento preventivo e resposta rápida estruturados na região.';
        } else {
          motivation = 'Mantenha uma delegacia operacional com energia, água e acesso viário.';
        }
        break;
      case 'obj_housing_expansion':
        currentValue = m.housingCapacity;
        if (m.housingDeficit > 0) {
          motivation = `Déficit atual de ${m.housingDeficit} vagas exige novas residências conectadas.`;
        } else if (m.housingCapacity >= obj.targetValue) {
          motivation = 'Oferta habitacional atende confortavelmente à demanda da população.';
        } else {
          motivation = 'Expanda moradias concluídas e abastecidas para alcançar a meta.';
        }
        break;
      case 'obj_jobs_growth':
        currentValue = m.jobsTotal;
        if (currentValue >= obj.targetValue) {
          motivation = 'Polo de empregos locais consolidado e gerando renda contínua.';
        } else if (unemployedCitizens > 0) {
          motivation = `${unemployedCitizens} moradores em idade ativa ainda buscam colocação no bairro.`;
        } else {
          motivation = 'Amplie comércios e serviços operacionais para atingir a meta de empregos.';
        }
        break;
      case 'obj_quality_of_life':
        currentValue = m.qualityOfLife;
        if (currentValue >= obj.targetValue) {
          motivation = 'Indicadores de bem-estar e convivência urbana superaram a meta da gestão.';
        } else {
          motivation = 'Equilibre áreas verdes, serviços essenciais e mobilidade para consolidar o bem-estar urbano.';
        }
        break;
      default:
        break;
    }

    const completed =
      obj.id === 'obj_housing_expansion'
        ? currentValue >= obj.targetValue && m.housingDeficit === 0
        : currentValue >= obj.targetValue;
    const progress = completed
      ? 100
      : clampProgress(obj.initialValue, currentValue, obj.targetValue);

    let rewardClaimed = Boolean(obj.rewardClaimed);
    if (completed && !rewardClaimed) {
      rewardClaimed = true;
      if (grantRewards) {
        treasuryReward += 25000;
        popularityReward += 2;
      }
    }

    const updated: MayorObjective = {
      ...obj,
      currentValue,
      motivation,
      progress,
      completed,
      rewardClaimed,
    };

    if (grantRewards && completed && !obj.rewardClaimed) {
      newlyCompleted.push(updated);
    }

    return updated;
  });

  return {
    objectives,
    newlyCompleted,
    treasuryReward,
    popularityReward,
  };
}
