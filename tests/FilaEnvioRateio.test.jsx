import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import FilaEnvioRateio from '../src/components/FilaEnvioRateio';

const render = (props) => renderToString(<FilaEnvioRateio aoAlternar={() => {}} {...props} />).replace(/<!-- -->/g, '');
const item = { id: '1', usina_id: 'u1', usina: 'Usina Teste', criada_em: '2027-01-02', ucs: [{}, {}] };

describe('FilaEnvioRateio (Lista de Rateio)', () => {
  it('desligado, com lista pronta e prazo da estratégia', () => {
    const html = render({
      ligado: false, itens: [item],
      estrategias: [{ usina: { id: 'u1' }, e: { situacao: 'ajustar', passos: { gerar: true }, envioAte: new Date(2027, 0, 13) } }],
    });
    expect(html).toContain('Envio desligado');
    expect(html).toContain('2 UCs');
    expect(html).toContain('13/01/2027');
    expect(html).toContain('Pronta para enviar.');
  });

  it('parada mostra o motivo e a solicitação aberta', () => {
    const html = render({ ligado: true, itens: [{ ...item, envio_status: 'parado', envio_motivo: 'Titular diferente.', envio_protocolo: '2701010001' }] });
    expect(html).toContain('Envio ligado');
    expect(html).toContain('Parou: Titular diferente. Solicitação 2701010001 aberta no portal.');
  });

  it('avisa quando a lista mudou com a solicitação aberta, e quando não há nada', () => {
    expect(render({ ligado: true, itens: [{ ...item, envio_protocolo: '2701010001', lista_mudou: true }] })).toContain('a lista mudou no CRM');
    expect(render({ ligado: true, itens: [] })).toContain('Nenhuma lista esperando envio.');
  });
});
