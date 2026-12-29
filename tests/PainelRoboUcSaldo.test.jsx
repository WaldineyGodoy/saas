import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import PainelRoboUcSaldo from '../src/components/PainelRoboUcSaldo';

const render = (config, estrategias) => renderToString(
  <PainelRoboUcSaldo config={{ antecedencia_dias: 10, ...config }} estrategias={estrategias} hoje={new Date(2027, 0, 2)} aoAlternar={() => {}} />
).replace(/<!-- -->/g, '');

const estrategias = [
  { usina: { id: '1', name: 'Usina Sem Overbook' }, e: { disponivel: true, situacao: 'sem_overbook' } },
  { usina: { id: '2', name: 'Usina Com Tarefa' }, e: { disponivel: true, situacao: 'ajustar', envioAte: new Date(2027, 0, 13), ucSaldo: { numero: '201' }, passos: {} } },
];

describe('PainelRoboUcSaldo (Lista de Rateio)', () => {
  it('desligado, diz o que faria; a usina com tarefa vem primeiro', () => {
    const html = render({ ativo: false }, estrategias);
    expect(html).toContain('Desligado');
    expect(html).toContain('O que ele faria: 1 usina com tarefa');
    expect(html).toContain('Em 03/01/2027, põe a UC 201');
    expect(html.indexOf('Usina Com Tarefa')).toBeLessThan(html.indexOf('Usina Sem Overbook'));
  });

  it('ligado e sem tarefa', () => {
    const html = render({ ativo: true }, estrategias.slice(0, 1));
    expect(html).toContain('Ligado');
    expect(html).toContain('O que ele vai fazer: nada por enquanto');
  });
});
