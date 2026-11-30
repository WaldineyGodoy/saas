import { describe, it, expect } from 'vitest';
import {
    folhasProcuracao, paginasProcuracao, qualificacaoOutorgante, poderesProcuracao,
    concessionariasDasUcs, UCS_PRIMEIRA_FOLHA_UNICA
} from '../src/lib/procuracaoAssinante.js';
import { textoLinksContratoEProcuracaoCrm } from '../src/lib/contratoLink.js';

const ucs = (n, conc = 'Neoenergia Cosern') => Array.from({ length: n }, (_, i) => ({ id: `u${i}`, numero_uc: `${1000 + i}`, concessionaria: conc }));

describe('procuração do assinante: folhas', () => {
    it('cabe numa folha até o limite da folha única', () => {
        expect(folhasProcuracao(ucs(0))).toEqual([[]]);
        expect(paginasProcuracao(ucs(UCS_PRIMEIRA_FOLHA_UNICA))).toBe(1);
    });

    it('nunca perde nem repete UC e a última folha nunca fica vazia', () => {
        for (let n = 1; n <= 60; n++) {
            const lista = ucs(n);
            const folhas = folhasProcuracao(lista);
            expect(folhas.flat().map(u => u.id)).toEqual(lista.map(u => u.id));
            expect(folhas[folhas.length - 1].length).toBeGreaterThan(0);
        }
    });

    it('a última folha deixa folga para o carimbo', () => {
        for (let n = 6; n <= 60; n++) {
            const folhas = folhasProcuracao(ucs(n));
            expect(folhas[folhas.length - 1].length).toBeLessThanOrEqual(10);
        }
    });
});

describe('procuração do assinante: texto', () => {
    it('pessoa jurídica com representante sai representada', () => {
        const t = qualificacaoOutorgante({ name: 'ACME LTDA', cpf_cnpj: '05.434.625/0001-85', cidade: 'Natal', uf: 'RN', representante_nome: 'Fulano', representante_cpf: '***.369.224-**' });
        expect(t).toContain('pessoa jurídica');
        expect(t).toContain('neste ato representada por Fulano, CPF ***.369.224-**');
    });

    it('pessoa física sai residente e domiciliada', () => {
        expect(qualificacaoOutorgante({ name: 'Maria', cpf_cnpj: '123.456.789-00' })).toContain('residente e domiciliado');
    });

    it('cita todas as concessionárias das UCs', () => {
        const lista = [...ucs(2), ...ucs(1, 'Energisa Paraíba')];
        expect(concessionariasDasUcs(lista)).toBe('Neoenergia Cosern e Energisa Paraíba');
        expect(poderesProcuracao(lista)).toContain('às concessionárias Neoenergia Cosern e Energisa Paraíba');
        expect(poderesProcuracao(ucs(1))).toContain('à concessionária Neoenergia Cosern');
    });

    it('mensagem leva os dois links, cada um no seu item', () => {
        const m = textoLinksContratoEProcuracaoCrm('Ana', 'https://l/contrato', 'https://l/procuracao');
        expect(m.indexOf('https://l/contrato')).toBeLessThan(m.indexOf('https://l/procuracao'));
        expect(m).toContain('Contrato de Adesão');
        expect(m).toContain('Procuração');
    });
});
