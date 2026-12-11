import React from 'react';
import { describe, it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import OriginadoresKanban from '../src/components/OriginadoresKanban';
import { montarCardsFunil } from '../src/lib/funilOriginador';

const render = (ui) => renderToString(ui).replace(/<!-- -->/g, '');
const AGORA = new Date('2026-12-02T12:00:00Z');

describe('Kanban de originadores', () => {
    const originadores = [
        { id: 'L', name: 'Lider Teste', cargo: 'lider', cpf_cnpj: '52998224725', pix_key: 'x', licenca_status: 'ativa', created_at: '2026-11-01T00:00:00Z' },
        { id: 'P', name: 'Parceiro Sem Pix', cargo: 'ppf', lider_id: 'L', cpf_cnpj: '52998224725', pix_key: '', created_at: '2026-12-01T00:00:00Z' },
    ];
    const convites = [
        { id: 'c1', lider_id: 'L', nome: 'Pessoa Convidada', email: 'p@exemplo.invalid', telefone: '84988881111', status: 'pendente', created_at: '2026-12-02T10:00:00Z' },
        { id: 'c2', lider_id: 'L', nome: 'Pessoa Aceita', status: 'aceito', parceiro_id: 'P', created_at: '2026-12-01T00:00:00Z' },
    ];
    const html = render(<OriginadoresKanban cards={montarCardsFunil(originadores, convites, AGORA)} onAbrir={() => {}} onCadastrar={() => {}} />);

    it('mostra as colunas e o convite pendente com ações', () => {
        for (const t of ['Convidado', 'Cadastro incompleto', 'Licença pendente', 'Ativo', 'Encerrado']) expect(html).toContain(t);
        expect(html).toContain('Pessoa Convidada');
        expect(html).toContain('(84) 98888-1111');
        expect(html).toContain('Reenviar');
        expect(html).toContain('Cadastrar');
        expect(html).toContain('Líder: Lider');
        expect(html).toContain('02/12/2026 · hoje');
    });
    it('parceiro que veio de convite ganha o selo e mostra o que falta', () => {
        expect(html).toContain('Convite do Líder');
        expect(html).toContain('Falta chave Pix');
        expect(html).not.toContain('Pessoa Aceita');
    });
});

describe('saldo no card', () => {
    it('mostra o saldo a receber do originador', () => {
        const cards = montarCardsFunil([{ id: 'o1', name: 'Fulano', cargo: 'ppf', active: true, cpf_cnpj: '52998224725', pix_key: 'x', licenca_status: 'isenta' }], []);
        const html = renderToString(<OriginadoresKanban cards={cards} onAbrir={() => {}} onCadastrar={() => {}} saldos={{ o1: 1234.5 }} />);
        expect(html).toContain('Saldo a receber');
        expect(html).toContain('1.234,50');
    });
});
