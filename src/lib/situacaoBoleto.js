/**
 * Situação de um boleto de arrendamento, para a tela.
 *
 * O status do banco conta a vida do repasse (a_pagar, enfileirado, falhou…).
 * Quem olha a lista quer saber outra coisa: pago, atrasado ou a vencer. No dia
 * do vencimento ainda não é atraso.
 */
export const hojeEmBrasilia = (agora = new Date()) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);

const VISUAL = {
    pago: { rotulo: 'Pago', cor: '#166534', fundo: '#dcfce7' },
    enviado: { rotulo: 'Enviado ao Asaas', cor: '#6d28d9', fundo: '#ede9fe' },
    atrasado: { rotulo: 'Atrasado', cor: '#b91c1c', fundo: '#fee2e2' },
    a_vencer: { rotulo: 'A vencer', cor: '#1d4ed8', fundo: '#dbeafe' }
};

export function situacaoBoleto({ status, vencimento }, hoje = hojeEmBrasilia()) {
    let id = 'a_vencer';
    if (status === 'pago') id = 'pago';
    else if (status === 'enfileirado') id = 'enviado';
    else if (vencimento && vencimento < hoje) id = 'atrasado';
    return { id, ...VISUAL[id] };
}

export const CONTA_ROTULO = { asaas: 'Asaas', btg: 'Banco BTG', externa: 'conta de terceiro' };
