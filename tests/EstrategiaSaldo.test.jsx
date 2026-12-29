import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import EstrategiaSaldo from '../src/components/EstrategiaSaldo';
import SaldoEnergiaUc, { SeloSaldoUc } from '../src/components/SaldoEnergiaUc';
import { estrategiaSaldo } from '../src/lib/estrategiaSaldo';

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');

// Dados fictícios: sobra em março, falta em abril e maio.
const forma = { '01': 1000, '02': 1000, '03': 2500, '04': 200, '05': 900, '06': 1000, '07': 1000, '08': 1000, '09': 1000, '10': 1000, '11': 1000, '12': 1000 };
const ucs = [
  { id: 'ug', numero_uc: '100', titular_conta: 'Usina X', tipo_unidade: 'geradora', status: 'ativo', franquia: 0, dia_leitura: 13 },
  { id: 'a', numero_uc: '201', titular_conta: 'Condomínio A', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 900, prioridade: 2, saldo_remanescente: true },
  { id: 'b', numero_uc: '202', titular_conta: 'Loja B', tipo_unidade: 'beneficiaria', status: 'ativo', franquia: 100, prioridade: 3 },
];
const saldos = { ug: [{ mes: '2026-12', kwh: 77 }], a: [{ mes: '2026-12', kwh: 1500 }] };
const montar = (p = {}) => render(
  <EstrategiaSaldo ucs={ucs} saldos={saldos}
    estrategia={estrategiaSaldo({ usina: { rateio_type: 'prioridade' }, ucs, geracaoMensal: forma, hoje: new Date(2027, 0, 5), ...p })} />
);

describe('EstrategiaSaldo (aba Técnico do modal da usina)', () => {
  it('mostra o que fazer, os passos e o saldo de cada UC, com a geradora', () => {
    const html = montar({ ganhoMinimo: 50 });
    expect(html).toContain('Passe a UC 201 para o fim da fila');
    expect(html).toContain('Gerar a lista');
    expect(html).toContain('1.500 kWh');
    expect(html).toContain('77 kWh');
    expect(html).toContain('conta de dez/2026');
    expect(html).toContain('sem dado'); // UC 202 ainda sem conta com saldo
  });

  it('sem overbook ou com rateio por porcentagem, o saldo das UCs continua na tela', () => {
    const plana = Object.fromEntries(Object.keys(forma).map((m) => [m, 1200]));
    [montar({ geracaoMensal: plana }), montar({ usina: { rateio_type: 'porcentagem' } })].forEach((html) => {
      expect(html).toContain('1.500 kWh');
      expect(html).not.toContain('Gerar a lista');
    });
  });
});

describe('Saldo de energia no modal da UC', () => {
  const historico = [{ mes: '2026-12', kwh: 1500 }, { mes: '2026-11', kwh: 1800 }];
  it('selo e quadro com a conta de referência e a variação', () => {
    expect(render(<SeloSaldoUc historico={historico} />)).toContain('Saldo 1.500 kWh');
    const html = render(<SaldoEnergiaUc historico={historico} ucSaldo />);
    expect(html).toContain('conta de dez/2026');
    expect(html).toContain('usou <strong');
    expect(html).toContain('300 kWh');
    expect(html).toContain('UC saldo da usina');
  });
  it('sem saldo em nenhuma conta: sem selo e aviso no quadro', () => {
    expect(render(<SeloSaldoUc historico={[]} />)).toBe('');
    expect(render(<SaldoEnergiaUc historico={[]} />)).toContain('Nenhuma conta desta UC trouxe o saldo ainda');
  });
});
