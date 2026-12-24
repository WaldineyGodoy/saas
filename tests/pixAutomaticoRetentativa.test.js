import { describe, it, expect } from 'vitest';
import { decidirPendencia, textoDoAviso, tratarPendencia } from '../supabase/functions/_shared/pix-automatico-retentativa.js';

const base = {
    troca_id: 't', consolidated_invoice_id: 'c', nome: 'Ana', valor: 100, link: 'https://asaas/i/1',
    vencimento: '2027-01-11', hoje: '2027-01-12', autorizacao_status: 'ACTIVE', asaas_instruction_id: 'ins',
    ordem_status: 'REFUSED', ordem_motivo: 'PAYMENT_OVERDUE', tentativas: 0, ultima_data: null, proxima_data: '2027-01-13',
};

describe('decidirPendencia', () => {
    it.each([
        ['saldo insuficiente tenta de novo', {}, 'retentar'],
        ['conta encerrada não insiste', { ordem_motivo: 'ACCOUNT_CLOSED' }, 'falhou'],
        ['recusa sem motivo não insiste', { ordem_motivo: null }, 'falhou'],
        ['antes do vencimento espera', { hoje: '2027-01-10' }, 'aguardar'],
        ['três tentativas esgotam', { tentativas: 3 }, 'falhou'],
        ['fora dos 7 dias esgota', { proxima_data: null }, 'falhou'],
        ['autorização cancelada', { autorizacao_status: 'CANCELLED', ordem_status: 'SCHEDULED' }, 'falhou'],
        ['ordem cancelada', { ordem_status: 'CANCELLED' }, 'falhou'],
        ['agendado antes da data', { ordem_status: 'SCHEDULED', hoje: '2027-01-05' }, 'aguardar'],
        ['sem ordem ainda', { ordem_status: null, hoje: '2027-01-05' }, 'aguardar'],
        ['agendado e dois dias depois, espera', { ordem_status: 'SCHEDULED', hoje: '2027-01-13' }, 'aguardar'],
        ['agendado e sem resposta', { ordem_status: 'SCHEDULED', hoje: '2027-01-14' }, 'conferir'],
        ['nova tentativa ainda por vir', { ordem_status: 'SCHEDULED', hoje: '2027-01-14', ultima_data: '2027-01-15' }, 'aguardar'],
    ])('%s', (_, muda, acao) => expect(decidirPendencia({ ...base, ...muda }).acao).toBe(acao));
});

function banco({ reserva = 'r1', avisado = false } = {}) {
    const feito = [];
    const anota = (nome, volta) => async (...a) => { feito.push([nome, ...a]); return volta; };
    return {
        feito, nomes: () => feito.map((f) => f[0]),
        db: {
            reservar: anota('reservar', reserva), concluir: anota('concluir'), registrarOrdem: anota('registrarOrdem'),
            avisar: anota('avisar', !avisado), reservarAviso: anota('reservarAviso', avisado ? null : 'a1'), historico: anota('historico'),
        },
    };
}

describe('tratarPendencia', () => {
    it('reserva antes de pedir, e avisa com a nova data', async () => {
        const b = banco();
        const asaas = async (...a) => { b.feito.push(['asaas', ...a]); return { id: 'ins2' }; };
        await tratarPendencia({ asaas, db: b.db, p: base });
        expect(b.nomes()).toEqual(['reservar', 'asaas', 'concluir', 'registrarOrdem', 'avisar', 'historico']);
        expect(b.feito[0]).toEqual(['reservar', 't', 1, '2027-01-13']);
        expect(b.feito[1]).toEqual(['asaas', 'POST', '/pix/automatic/paymentInstructions/ins/retries', { dueDate: '2027-01-13' }]);
        expect(b.feito[4][1].data).toBe('2027-01-13');
    });
    it('já reservada por outra execução: não pede de novo', async () => {
        const b = banco({ reserva: null });
        const asaas = () => { throw new Error('não devia chamar'); };
        expect((await tratarPendencia({ asaas, db: b.db, p: base })).acao).toBe('aguardar');
    });
    it('recusa da Asaas vira link; queda de rede vira conferência, sem avisar o assinante', async () => {
        const recusa = banco(); const rede = banco();
        const erro = (status) => async () => { throw Object.assign(new Error('x'), { status }); };
        expect((await tratarPendencia({ asaas: erro(400), db: recusa.db, p: base })).acao).toBe('falhou');
        expect(recusa.nomes()).toContain('avisar');
        expect((await tratarPendencia({ asaas: erro(undefined), db: rede.db, p: base })).acao).toBe('conferir');
        expect(rede.nomes()).not.toContain('avisar');
    });
    it('falha definitiva não repete histórico a cada dia', async () => {
        const b = banco({ avisado: true });
        await tratarPendencia({ asaas: null, db: b.db, p: { ...base, tentativas: 3 } });
        expect(b.nomes()).toEqual(['avisar']);
    });
});

it('os avisos levam data, valor e link certos', () => {
    expect(textoDoAviso('retentativa', { ...base, data: '2027-01-13' })).toMatch(/13\/01\/2027[\s\S]*https:\/\/asaas\/i\/1/);
    expect(textoDoAviso('boleto_substituido', base)).toMatch(/11\/01\/2027[\s\S]*não pague por ele/);
    expect(textoDoAviso('falhou', base)).toMatch(/não vamos tentar de novo[\s\S]*https:\/\/asaas\/i\/1/);
});
