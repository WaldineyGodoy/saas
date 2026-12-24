import { describe, expect, it } from 'vitest';
import { estadoPix, fmtQuando, rotuloPix, type AutorizacaoPix } from '../pixAutomatico';

const agora = new Date('2026-12-24T12:00:00Z');
const aut = (p: Partial<AutorizacaoPix>): AutorizacaoPix => ({
  id: 'a', status: 'CREATED', valor_primeira: 10, qr_payload: '000201', qr_expira_em: '2026-12-27T12:00:00Z',
  inicio_vigencia: '2027-01-24', ativada_em: null, ...p,
});

describe('estadoPix', () => {
  it('sem autorização ou cancelada: desligado', () => {
    expect(estadoPix(null, agora)).toBe('desligado');
    expect(estadoPix(undefined, agora)).toBe('desligado');
    expect(estadoPix(aut({ status: 'CANCELLED', qr_payload: null }), agora)).toBe('desligado');
  });
  it('código dentro da validade: aguardando', () => {
    expect(estadoPix(aut({}), agora)).toBe('aguardando');
    expect(estadoPix(aut({ qr_expira_em: null }), agora)).toBe('aguardando');
  });
  it('código fora da validade, sem código ou EXPIRED: vencido', () => {
    expect(estadoPix(aut({ qr_expira_em: '2026-12-24T12:00:00Z' }), agora)).toBe('vencido');
    expect(estadoPix(aut({ qr_payload: null }), agora)).toBe('vencido');
    expect(estadoPix(aut({ status: 'EXPIRED', qr_payload: null }), agora)).toBe('vencido');
  });
  it('ativo e recusado', () => {
    expect(estadoPix(aut({ status: 'ACTIVE', qr_payload: null }), agora)).toBe('ativo');
    expect(estadoPix(aut({ status: 'REFUSED', qr_payload: null }), agora)).toBe('recusado');
    expect(rotuloPix('ativo')).toEqual(['Ativo', 'ok']);
  });
});

describe('fmtQuando', () => {
  it('formata no horário do aparelho e aceita vazio', () => {
    expect(fmtQuando(new Date(2026, 11, 27, 9, 5).toISOString())).toBe('27/12 às 09:05');
    expect(fmtQuando(null)).toBe('—');
    expect(fmtQuando('x')).toBe('—');
  });
});
