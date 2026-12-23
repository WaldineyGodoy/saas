import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import RateioUCsTable from '../src/components/RateioUCsTable';

const ucs = [
    { id: 'ug', numero_uc: '100', tipo_unidade: 'geradora', status: 'ativo', prioridade: 1 },
    { id: 'b1', numero_uc: '200', tipo_unidade: 'beneficiaria', status: 'aguardando_conexao', prioridade: 2, franquia: 494 },
];
const render = (assinantes) => renderToString(
    <RateioUCsTable ucs={ucs} assinantes={assinantes} isPorcentagem={false} primaryColor="#003366" />
).replace(/<!-- -->/g, '');

describe('RateioUCsTable', () => {
    it('mostra o assinante logo à direita do número da UC', () => {
        const html = render({ erro: false, porUc: {
            ug: { subscriber: null, titular_fatura: { name: 'Titular Teste' } },
            b1: { subscriber: { name: 'Assinante Teste' }, titular_fatura: { name: 'Titular Teste' } },
        } });
        expect(html).toMatch(/Nº UC<\/th><th[^>]*>Assinante</);
        expect(html).toMatch(/200<\/div><\/td><td[^>]*>Assinante Teste<\/td>/);
    });
    it('UG sem assinante mostra o titular da conta; beneficiária não', () => {
        const html = render({ erro: false, porUc: {
            ug: { subscriber: null, titular_fatura: { name: 'Titular Teste' } },
            b1: { subscriber: null, titular_fatura: { name: 'Titular Teste' } },
        } });
        expect(html.match(/Titular Teste/g)).toHaveLength(1);
        expect(html).toContain('Titular da conta');
        expect(html).toContain('Sem assinante');
    });
    it('distingue carregando de falha', () => {
        expect(render(null)).toContain('Carregando');
        expect(render({ erro: true, porUc: {} })).toContain('Não foi possível carregar');
    });
});
