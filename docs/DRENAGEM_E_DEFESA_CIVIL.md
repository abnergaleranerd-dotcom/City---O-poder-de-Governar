# Drenagem e Defesa Civil

Atualização de 30/11/2026 integrada sobre a versão social publicada em `581ef717`.

## Uso

Abra **Planejamento** para consultar chuva e previsão, programas de emergência, indicadores por setor e histórico dos últimos dias. Selecione um lote no mapa para construir drenagem (R$ 12.000, três dias, R$ 180/mês), limpar bueiros (R$ 600) e reparar construções após a água baixar.

As camadas **Inundação**, **Drenagem urbana** e **Influência criminal** complementam os mapas sociais existentes. A água é representada no cenário por malha instanciada; os modelos GLB existentes foram preservados.

Profundidade e duração da inundação acumulam danos. A partir de 60% o imóvel é interditado; com 100% fica destruído. Moradias, serviços, oferta alimentar e empregos deixam de estar disponíveis quando o prédio está interditado ou inundado. Vias com pelo menos 0,45 m são retiradas das rotas. Reparos só podem iniciar com menos de 0,15 m e exigem conclusão da reforma para reabrir o imóvel.

O avanço rápido processa os dias intermediários. Custos recorrentes são cobrados diariamente e incluídos no relatório mensal sem duplicação. Clima, dano, obras e políticas são preservados no snapshot v4; partidas antigas são normalizadas.

## Compatibilidade e escopo

Famílias, vínculos sociais, histórico econômico, assistência municipal e modelos 3D da versão existente são mantidos. Os programas de alimentação e abrigos deste painel são medidas emergenciais agregadas, complementares aos serviços e equipamentos sociais existentes. A hidrologia é um modelo de jogo simplificado. Influência criminal e corrupção continuam indicadores agregados; não há entidades de facções ou contratos individualizados nesta atualização.

## Validação

- Verificação de tipos e compilação aprovadas.
- 18 testes focados de drenagem, painéis e persistência aprovados.
- Suíte completa: 80 testes, 78 aprovados e duas falhas preexistentes, reproduzidas em checkout isolado do commit anterior: recuperação de fome no cenário C e comparação de recessão/recuperação em 12 meses. Nenhuma asserção foi removida ou afrouxada nesta atualização.
- Corrigidas referências preexistentes à função de árvore inexistente e três rótulos de ocupação ausentes, identificados pela verificação de tipos.
- Dependência esbuild compatibilizada com Vite 8; instalação da Vercel usa `npm ci` e lockfile reproduzível.
- Conferência visual interativa de WebGL permanece pendente; a renderização estática dos painéis foi testada.
