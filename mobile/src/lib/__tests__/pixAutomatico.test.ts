import { describe, expect, it } from 'vitest';
import { debitoDaFatura, estadoPix, fmtQuando, rotuloPix, type AutorizacaoPix } from '../pixAutomatico';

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

describe('debitoDaFatura', () => {
  const f = { id: 'f1', vencimento: '2027-02-10', emAberto: true };
  const ativa = { disponivel: true, autorizacao: aut({ status: 'ACTIVE', qr_payload: null }) };
  it('sem liberação do servidor: oculto', () => {
    expect(debitoDaFatura(undefined, f, agora).tipo).toBe('oculto');
    expect(debitoDaFatura({ disponivel: false }, f, agora).tipo).toBe('oculto');
  });
  it('desligado: oferece só com fatura em aberto', () => {
    expect(debitoDaFatura({ disponivel: true, autorizacao: null }, f, agora).tipo).toBe('oferecer');
    expect(debitoDaFatura({ disponivel: true, autorizacao: null }, { ...f, emAberto: false }, agora).tipo).toBe('oculto');
  });
  it('ativo sem débito da fatura: só promete agendar o que vence dentro da vigência', () => {
    expect(debitoDaFatura(ativa, f, agora)).toEqual({ tipo: 'ativo', inicio: '2027-01-24', seraAgendada: true });
    expect(debitoDaFatura(ativa, { ...f, vencimento: '2027-01-10' }, agora)).toMatchObject({ tipo: 'ativo', seraAgendada: false });
    expect(debitoDaFatura(ativa, { ...f, emAberto: false }, agora)).toMatchObject({ tipo: 'ativo', seraAgendada: false });
  });
  it('débito agendado ou recusado vale só para as faturas dele', () => {
    const com = (situacao: 'agendado' | 'recusado') => ({ ...ativa, debitos: [{ invoice_ids: ['f0', 'f1'], vencimento: '2027-02-11', situacao }] });
    expect(debitoDaFatura(com('agendado'), f, agora)).toEqual({ tipo: 'agendado', vencimento: '2027-02-11' });
    expect(debitoDaFatura(com('recusado'), f, agora).tipo).toBe('recusado');
    expect(debitoDaFatura(com('agendado'), { ...f, id: 'f9' }, agora).tipo).toBe('ativo');
    expect(debitoDaFatura({ ...ativa, debitos: [{ vencimento: null, situacao: 'agendado' }] }, f, agora).tipo).toBe('ativo');
  });
  it('débito agendado vale mesmo com a autorização já encerrada', () => {
    const pix = { disponivel: true, autorizacao: aut({ status: 'CANCELLED' }), debitos: [{ invoice_ids: ['f1'], vencimento: null, situacao: 'agendado' as const }] };
    expect(debitoDaFatura(pix, f, agora)).toEqual({ tipo: 'agendado', vencimento: '2027-02-10' });
  });
});

describe('fmtQuando', () => {
  it('formata no horário do aparelho e aceita vazio', () => {
    expect(fmtQuando(new Date(2026, 11, 27, 9, 5).toISOString())).toBe('27/12 às 09:05');
    expect(fmtQuando(null)).toBe('—');
    expect(fmtQuando('x')).toBe('—');
  });
});
