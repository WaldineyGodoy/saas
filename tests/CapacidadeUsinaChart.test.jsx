import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import CapacidadeUsinaChart from '../src/components/CapacidadeUsinaChart';
import { resumoCapacidadeMensal } from '../src/lib/capacidade';

// React 19 SSR emite <!-- --> entre textos adjacentes.
const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');

const usina = { geracao_estimada_kwh: 1000 };
const ucs = [
  { id: 'ug', numero_uc: '100', tipo_unidade: 'geradora', status: 'ativo', franquia: 50 },
  { id: 'a', numero_uc: '201', titular_conta: 'Condomínio A', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 600, prioridade: 2 },
  { id: 'b', numero_uc: '202', titular_conta: 'Loja B', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 300, prioridade: 3 },
];
const hoje = new Date(2026, 9, 10); // outubro

const montar = (lista, extra = {}) => render(
  <CapacidadeUsinaChart resumo={resumoCapacidadeMensal(usina, lista, null, hoje)} usina={usina} ucs={lista}
    geracaoMensal={null} ano={2026} hoje={hoje} {...extra} />
);

describe('CapacidadeUsinaChart (aba Técnico do modal da usina)', () => {
  it('sem overbook: nenhuma UC descoberta e disponível do mês atual', () => {
    const html = montar(ucs);
    expect(html).toContain('Disponível em Out');
    expect(html).toContain('50 kWh');
    expect(html).toContain('nenhum mês');
    expect(html).toContain('Nenhuma. As franquias das 2 UC(s) cabem');
    expect((html.match(/>\+50</g) || []).length).toBe(12); // sobra positiva em todos os meses
    expect(html).toContain('+600 kWh'); // saldo do ano
  });

  it('com overbook: lista a UC do fim da prioridade com o descoberto do ano', () => {
    const lista = [...ucs, { id: 'c', numero_uc: '203', titular_conta: 'Casa C', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 200, prioridade: 4 }];
    const html = montar(lista);
    expect(html).toContain('Excedente em Out');
    expect(html).toContain('12 meses');
    expect(html).toContain('UCs descobertas (1)');
    expect(html).toContain('203');
    expect(html).toContain('prior. 4');
    expect(html).toContain('Casa C');
    expect((html.match(/>150</g) || []).length).toBe(12); // 150 kWh descobertos na linha da UC, nos 12 meses
    expect((html.match(/>−150</g) || []).length).toBe(12); // saldo negativo (overbook) nos 12 meses
    expect(html).toContain('−1.800 kWh'); // saldo do ano
    expect(html).toContain('1.800 kWh'); // total do ano, depois de dezembro
    expect(html).not.toContain('Loja B');
    expect(html).toContain('Como ler:');
    expect(html).not.toContain('Mesma regra dos cards');
  });

  it('sem geração estimada: orienta a preencher kWp e cidade', () => {
    const html = render(<CapacidadeUsinaChart resumo={resumoCapacidadeMensal({}, ucs, null, hoje)} usina={{}} ucs={ucs} geracaoMensal={null} hoje={hoje} />);
    expect(html).toContain('Sem geração estimada para esta usina');
  });
});
