import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { agruparPorLider, filtrarLideres, indicacoesPorOriginador, montarIndicacoes, rotuloStatusIndicacao } from '../src/lib/redeOriginador';
import ListaIndicacoes from '../src/components/ListaIndicacoes';
import FiltroLiderBusca from '../src/components/FiltroLiderBusca';

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');

const L1 = { id: 'L1', name: 'Ana Lider', cargo: 'lider', email: 'ana@exemplo.invalid' };
const L2 = { id: 'L2', name: 'Bruno Lider', cargo: 'lider' };
const P1 = { id: 'P1', name: 'Carla Parceira', cargo: 'ppf', lider_id: 'L1', phone: '84988881111' };
const P2 = { id: 'P2', name: 'Davi Parceiro', cargo: 'ppp', lider_id: 'L1' };
const S1 = { id: 'S1', name: 'Eva Solta', cargo: 'ppf' };
const X = { id: 'X', name: 'Fabio Orfao', cargo: 'ppf', lider_id: 'apagado' };

describe('lista por Líder', () => {
    const todos = [P2, S1, L2, P1, L1, X];
    it('um grupo por Líder com a equipe, e Sem Líder no fim', () => {
        const g = agruparPorLider(todos);
        expect(g.map((x) => x.id)).toEqual(['L1', 'L2', 'sem-lider']);
        expect(g[0].membros.map((m) => m.id)).toEqual(['P1', 'P2']);
        expect(g[0].total).toBe(2);
        expect(g[1].membros).toEqual([]);
        expect(g[2].membros.map((m) => m.id)).toEqual(['S1', 'X']);
    });
    it('busca: o grupo aparece se o Líder ou alguém da equipe casar', () => {
        const casa = (t) => (o) => o.name.toLowerCase().includes(t);
        const g = agruparPorLider(todos, casa('carla'));
        expect(g.map((x) => x.id)).toEqual(['L1']);
        expect(g[0].membros.map((m) => m.id)).toEqual(['P1']);
        const g2 = agruparPorLider(todos, casa('ana'));
        expect(g2[0].membros.map((m) => m.id)).toEqual(['P1', 'P2']);
    });
    it('filtro de Líder digitável', () => {
        expect(filtrarLideres([L1, L2], 'bru').map((l) => l.id)).toEqual(['L2']);
        expect(filtrarLideres([L1, L2], 'ANA@').map((l) => l.id)).toEqual(['L1']);
        expect(filtrarLideres([L1, L2], '').length).toBe(2);
        const html = render(<FiltroLiderBusca lideres={[L1, L2]} value="L2" onChange={() => {}} />);
        expect(html).toContain('Bruno Lider');
        expect(html).toContain('role="combobox"');
    });
});

describe('indicações', () => {
    const assinantes = [{ id: 's1', name: 'Cliente Um', status: 'ativo', originator_id: 'P1', lead_id: 'l1', created_at: '2026-11-10' }];
    const leads = [
        { id: 'l1', name: 'Cliente Um', status: 'ativacao', originator_id: 'P1', created_at: '2026-11-01' },
        { id: 'l2', name: 'Lead Dois', status: 'negociacao', originator_id: 'P1', created_at: '2026-11-20' },
        { id: 'l3', name: 'Lead Tres', status: 'simulacao', originator_id: 'P2', created_at: '2026-11-21' },
    ];
    const ind = montarIndicacoes(assinantes, leads);
    it('lead que virou assinante não repete', () => {
        expect(ind.map((i) => i.id)).toEqual(['l-l3', 'l-l2', 's-s1']);
        const m = indicacoesPorOriginador(ind);
        expect(m.get('P1').length).toBe(2);
        expect(m.get('P2').length).toBe(1);
    });
    it('tabela mostra tipo e status', () => {
        const html = render(<ListaIndicacoes itens={ind} />);
        expect(html).toContain('Assinante');
        expect(html).toContain('Lead');
        expect(html).toContain('Negociação');
        expect(rotuloStatusIndicacao('ativo_inadimplente')).toBe('Ativo inadimplente');
        expect(render(<ListaIndicacoes itens={[]} vazio="Nada" />)).toContain('Nada');
    });
});
