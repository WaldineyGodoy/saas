import { describe, test, expect } from 'vitest';
import { createRequire } from 'module';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';
import { compensacaoDaConta, separarCompensacao } from '../supabase/functions/_shared/compensacao-conta.js';
import { naoCompensado } from '../src/lib/geracaoPropria.js';
import { parseEnergyBillText } from '../src/lib/energyBillParser.js';
import GeracaoPropriaUc from '../src/components/GeracaoPropriaUc.jsx';

const extrator = createRequire(import.meta.url)('../scraper/extrator.js');

// Linhas no formato da conta, com números fictícios.
const CONSUMO = 'Consumo-TUSD kWh 1.500,00 0,65000000 975,00\nConsumo-TE kWh 1.500,00 0,39000000 585,00\n';
const USINA = 'G2Comp.oUC-nM-TUSD kWh 1.000,00- 0,43000000 430,00-\nG2Comp.oUC-nM-TE kWh 1.000,00- 0,39000000 390,00-\n';
const PROPRIA = 'G2Comp.mUC-nM-TUSD kWh 200,00- 0,45000000 90,00-\nG2Comp.mUC-nM-TE kWh 200,00- 0,39000000 78,00-\n';

describe('origem da energia compensada', () => {
    test('separa usina e geração própria, em qualquer ordem', () => {
        for (const texto of [USINA + PROPRIA, PROPRIA + USINA]) {
            expect(compensacaoDaConta(CONSUMO + texto)).toEqual({
                compensado_usina_kwh: 1000, compensado_proprio_kwh: 200,
                tusd_compensado_usina_unit: 0.43, tusd_compensado_proprio_unit: 0.45,
            });
        }
    });
    test('só uma das origens: a outra é zero', () => {
        expect(compensacaoDaConta(USINA).compensado_proprio_kwh).toBe(0);
        expect(compensacaoDaConta(PROPRIA).compensado_usina_kwh).toBe(0);
    });
    test('reajuste no meio do ciclo soma os kWh e pondera a tarifa', () => {
        const r = compensacaoDaConta(USINA + 'G2Comp.oUC-nM-TUSD kWh 3.000,00- 0,47000000 1.410,00-\nG2Comp.oUC-nM-TE kWh 3.000,00- 0,40000000 1.200,00-');
        expect(r.compensado_usina_kwh).toBe(4000);
        expect(r.tusd_compensado_usina_unit).toBeCloseTo(0.46, 8);
    });
    test('sem linha de compensação não inventa origem', () => {
        expect(compensacaoDaConta(CONSUMO)).toBeNull();
    });
    test('leitura da tela traz a origem e mantém o total', () => {
        const r = parseEnergyBillText(CONSUMO + USINA + PROPRIA);
        expect(r.consumoCompensado).toBe(1200);
        expect(r.origemCompensacao).toMatchObject({ compensado_usina_kwh: 1000, compensado_proprio_kwh: 200 });
    });
});

describe('colunas gravadas (tela e robô com a mesma regra)', () => {
    const campos = { consumo_compensado: 1200, tusd_compensado_unit: 0.43, ...compensacaoDaConta(USINA + PROPRIA) };
    const soUsina = { consumo_compensado: 1000, tusd_compensado_unit: 0.43, ...compensacaoDaConta(USINA) };
    const separado = { consumo_compensado: 1000, tusd_compensado_unit: 0.43, compensado_proprio_kwh: 200, tusd_compensado_proprio_unit: 0.45 };
    const casos = [
        ['marcada: só a usina', campos, 'beneficiaria', true, separado],
        ['marcada, tipo vazio', campos, null, true, separado],
        ['sem marca: cobra as duas, como hoje', campos, 'beneficiaria', false, { consumo_compensado: 1200, tusd_compensado_unit: 0.43, compensado_proprio_kwh: null, tusd_compensado_proprio_unit: null }],
        ['sem marca e sem mUC', soUsina, 'beneficiaria', undefined, { consumo_compensado: 1000, tusd_compensado_unit: 0.43, compensado_proprio_kwh: 0, tusd_compensado_proprio_unit: null }],
        ['geradora: tudo no total', campos, 'geradora', false, { consumo_compensado: 1200, tusd_compensado_unit: 0.43, compensado_proprio_kwh: 0, tusd_compensado_proprio_unit: null }],
        ['Edge Function antiga', { consumo_compensado: 500, tusd_compensado_unit: 0.4 }, 'beneficiaria', true, { consumo_compensado: 500, tusd_compensado_unit: 0.4 }],
    ];
    test.each(casos)('%s', (_nome, entrada, tipo, marcada, esperado) => {
        expect(separarCompensacao(entrada, tipo, marcada)).toEqual(esperado);
        expect(extrator.separarCompensacao(entrada, tipo, marcada)).toEqual(esperado);
        expect(extrator.paraInvoice(entrada, tipo, marcada)).toMatchObject(esperado);
    });
});

describe('energia não compensada', () => {
    test('geração própria sai do kWh cobrado e deixa só o Fio B', () => {
        const r = naoCompensado({ consumo_kwh: 1500, consumo_compensado: 1000, compensado_proprio_kwh: 200, tusd_apurado: 0.65, tusd_compensado_proprio_unit: 0.45 }, 1.04);
        expect(r.kwh).toBe(300);
        expect(r.reais).toBeCloseTo(300 * 1.04 + 200 * 0.2, 8);
    });
    test('sem geração própria a conta é a de sempre', () => {
        expect(naoCompensado({ consumo_kwh: 1500, consumo_compensado: 1000 }, 1.04).reais).toBeCloseTo(520, 8);
    });
});

describe('marcação no cadastro da UC', () => {
    const tela = (props) => renderToString(createElement(GeracaoPropriaUc, { onChange: () => {}, ...props }));
    test('desligada não lista efeitos; ligada explica o que muda', () => {
        expect(tela({ ligada: false, alterado: false })).toContain('aria-checked="false"');
        expect(tela({ ligada: false, alterado: false })).not.toContain('Fio B');
        expect(tela({ ligada: true, alterado: true })).toMatch(/aria-checked="true"[\s\S]*Fio B[\s\S]*Alteração pendente/);
    });
});
