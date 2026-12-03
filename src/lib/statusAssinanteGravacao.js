/**
 * Status do assinante no salvamento do modal.
 *
 * O modal guarda o status lido quando abriu. Se o contrato for assinado
 * enquanto ele esta aberto (o webhook da Autentique promove para
 * "contrato_assinado"), salvar qualquer outro campo regravaria o status
 * antigo e desfaria a promocao (BEM Potiguar, 26/11/2026).
 *
 * Em edicao, o status so vai no UPDATE se a pessoa mexeu no campo Status.
 * Em cadastro novo, o status do formulario sempre vai.
 */
export function statusParaGravar(dados, { criacao, statusEditado }) {
    const copia = { ...dados };
    if (!criacao && !statusEditado) delete copia.status;
    return copia;
}
