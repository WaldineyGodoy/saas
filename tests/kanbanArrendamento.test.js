import { describe, it, expect } from 'vitest';
import { montarKanban } from '../src/lib/kanbanArrendamento';

const HOJE = '2026-12-23';
const ben = (a) => ({ leased_area_id: a, nome: 'X' });
const bol = (id, a, vencimento, repasse = null) => ({ id, valor: 100, vencimento, repasse, beneficiario: ben(a) });
const rep = (id, a, vencimento, status) => ({ id, valor: 600, vencimento, status, beneficiario: ben(a) });
const areas = [{ id: 'A', nome: 'Obra' }, { id: 'B', nome: 'Gerando' }, { id: 'C', nome: 'Nova', valor_aluguel: 600 }];
const usinas = [{ name: 'UA', leased_area_id: 'A', status: 'pre_operacao' }, { name: 'UB', leased_area_id: 'B', status: 'gerando' }];
const ids = (l) => l.map(x => x.id);

describe('montarKanban', () => {
    it('separa por situação e não duplica repasse que já tem boleto', () => {
        const k = montarKanban({
            areas, usinas,
            boletos: [bol('1', 'A', '2026-12-10'), bol('2', 'A', '2027-01-10'), bol('3', 'A', '2026-11-10', { id: 'r3', status: 'pago' })],
            repasses: [rep('r3', 'A', '2026-11-10', 'pago'), rep('r4', 'B', '2026-12-05', 'enfileirado')]
        }, HOJE);
        expect(ids(k.atrasado)).toEqual(['boleto-1']);
        expect(ids(k.a_vencer)).toEqual(['boleto-2']);
        expect(ids(k.pago)).toEqual(['boleto-3']);
        expect(ids(k.enviado)).toEqual(['repasse-r4']);
        expect(k.atrasado[0].area).toBe('Obra');
    });
    it('área sem nenhuma parcela fica Sem Parcelamento', () => {
        const k = montarKanban({ areas, usinas, boletos: [bol('1', 'A', '2027-01-10')], repasses: [rep('r', 'B', '2026-12-05', 'pago')] }, HOJE);
        expect(ids(k.sem_parcelamento)).toEqual(['area-C']);
    });
    it('pré-operação com tudo pago volta a Sem Parcelamento; em operação, não', () => {
        const k = montarKanban({ areas: areas.slice(0, 2), usinas, repasses: [rep('x', 'A', '2026-09-10', 'pago'), rep('y', 'B', '2026-09-05', 'pago')] }, HOJE);
        expect(ids(k.sem_parcelamento)).toEqual(['area-A']);
        expect(k.pago).toHaveLength(2);
    });
});
